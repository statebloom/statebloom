// Production write-path bindings. The write-path coordinator drives the pure intent machine through
// injected ports; this module is the thin layer that satisfies those ports against the real
// infrastructure:
//
//  - createHttpIntentSubmitPort: an IntentSubmitPort over an HTTP mutation API on the
//    application's server. It sends the intent's change + expected_revision (+ intent_id for
//    idempotency) and maps the HTTP outcome to a ServerResult: 200 is ack(new revision), a 409
//    revision mismatch is conflict(authoritative snapshot), a transient status is retry, 401 is
//    undelivered (thrown), and any other refusal is reject.
//  - createSyncBackSink: a SyncSink wrapper that drives coordinator.applySyncBatch for every
//    authoritative batch of the overlaid table (sync handoff: reconcile base + GC confirmed
//    intents) before forwarding the batch unchanged to the underlying store sink.
//  - createSyncBackSinks: the list form of createSyncBackSink; folds N per-entity entries (each
//    with its own coordinator + overlayTable) over a single base sink, so a consumer with multiple
//    optimistic entities does not hand-nest createSyncBackSink calls one level per entity.
//  - bootCoordinator: rehydrate the intent log from PGlite via rehydrateLog and build the
//    coordinator so a reload preserves optimistic, not-yet-confirmed writes.
//
// The HTTP transport is an injected `send` so this stays testable headless and the app supplies the
// real fetch adapter (auth headers, base URL); HTTP never leaks into the store core.

import type { EntityId, IntentId, WorkspaceId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import type { PgliteEngine } from '../engine.js';
import type { RowChange, SyncSink } from '../sync/sync-source.js';
import {
  createLog,
  requeue,
  type BaseRow,
  type IntentLog,
  type ServerResult,
  type SyncBaseEntry,
} from './machine.js';
import {
  collectConfirmedCreates,
  confirmedCreateEntities,
  createWritePathCoordinator,
  removeSyncedRows,
  seededRowEntities,
  type IntentSubmitPort,
  type WritePathCoordinator,
} from './coordinator.js';
import {
  bootSchema,
  claimStoreOwner,
  wipeSchema,
  type ClientSchema,
  type StaleSchemaCheck,
} from '../schema-loader.js';
import type { TraceSettings } from '../trace.js';
import { createPgliteIntentPersistence, rehydrateLog } from './store.js';

/** A transport-agnostic HTTP response the submit port maps to a ServerResult. */
export interface MutationResponse {
  body: unknown;
  /**
   * The response's `Retry-After` header, pre-parsed to milliseconds by the transport adapter
   * and kept out of `toServerResult`'s pure table so it stays Headers-API-agnostic.
   * `undefined` when the header was absent; `toServerResult` then retries after its default delay.
   */
  retryAfterMs?: number;
  status: number;
}

/** Fallback when a retryable response (a 503 shed, or a 408/429/502/503/504) carries no parsed
 * `Retry-After`: a client-side default keeps the retry loop bounded and legible rather than
 * defaulting to "no delay". */
const DEFAULT_RETRY_AFTER_MS = 2000;

/** Statuses that mean "the server did not evaluate this write": a timeout, a rate limit,
 * a gateway failure, or an unavailable service. The write is replayed, never reverted. */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([408, 429, 502, 503, 504]);

/** The injected HTTP call: issue a mutation request and resolve its (already-parsed) response. */
export type MutationSender = (request: {
  body: Record<string, unknown>;
  method: 'PATCH' | 'POST';
  path: string;
}) => Promise<MutationResponse>;

export interface HttpSubmitPortOptions {
  /** Entity-specific mutation API shape: the concrete adapter the consumer supplies. */
  mutation: EntityMutationAdapter;
  send: MutationSender;
  workspaceId: WorkspaceId;
}

/**
 * The entity-specific shape of the mutation API the submit port speaks to: which audit label
 * means "create" (POST vs PATCH), how to build the create/update request paths from the workspace +
 * intent, and how to read the new revision / a revision-conflict snapshot out of the response body.
 * Lifting these out keeps the port's logic (idempotency, the causal base (invariant I3), and never
 * silently applying a conflict (invariant I4)) entity-agnostic. The concrete adapter is supplied by
 * the consuming app (e.g. one adapter for tasks and one for comments).
 */
export interface EntityMutationAdapter {
  /** The audit label that marks a create intent (POST). All other labels are field-update PATCHes. */
  readonly createAuditLabel: string;
  /**
   * Build the create POST path from the workspace and the create `change`; `undefined` means reject (a
   * required field, e.g. the parent id, is absent from `change`).
   */
  createPath(workspaceId: WorkspaceId, change: Record<string, unknown>): string | undefined;
  /**
   * Optional: read the ack from a 2xx body, saying whether its revision is proven to be the one
   * this intent's write produced. Return `rebaseSiblings: true` only then, also on a replay of the
   * same `intent_id`: a replay's current revision can include a foreign write that landed after
   * the original, and rebasing onto it would send the writes queued behind this one past that
   * write. `rebaseSiblings: false` for a 2xx that cannot report the produced revision. `undefined`
   * (or no method): `readRevision` decides, and the ack does not rebase. Without a proven ack, a
   * write queued behind another write to the same entity is sent at its original
   * `expectedRevision` and conflicts once the earlier write advanced the row.
   */
  readAck?(body: unknown): { rebaseSiblings: boolean; serverRevision: number } | undefined;
  /** Read an optimistic-lock conflict's authoritative snapshot from a non-2xx body; `undefined` means not a recognized conflict. */
  readConflict(body: unknown): { currentRevision: number; currentValue: unknown } | undefined;
  /**
   * Read the new server revision from a 2xx body when `readAck` is absent or returns `undefined`;
   * the ack does not rebase (`rebaseSiblings: false`). `undefined` means the machine cannot
   * advance, so reject.
   */
  readRevision(body: unknown): number | undefined;
  /** Build the update PATCH path for an existing entity. */
  updatePath(workspaceId: WorkspaceId, entityId: EntityId): string;
}

/**
 * The HTTP-status to ServerResult decision table, shared by the create (POST) and
 * update (PATCH) branches of `createHttpIntentSubmitPort.submit`. Only "the server evaluated and
 * refused this write" rejects; a status meaning "not evaluated" keeps the optimistic write.
 *
 * | Status                                  | Result                                              |
 * | --------------------------------------- | --------------------------------------------------- |
 * | 2xx with a readable revision            | `ack` (`readAck` first, then `readRevision`)        |
 * | 2xx without a readable revision         | `reject` (cannot advance on an unknown revision)    |
 * | 409 with a readable conflict snapshot   | `conflict` when `opts.allowConflict`, else `reject` |
 * | 503 `service_overloaded`        | `retry`                                             |
 * | 408, 429, 502, 503 without code, 504    | `retry`                                             |
 * | 401                                     | never reaches this table: `submit` throws it        |
 * | 400, 404, 410, 413, 422, 500, other 4xx | `reject`                                            |
 *
 * A conflict snapshot whose `currentValue` is not an object is not readable.
 *
 * An `ack` read by `readRevision` carries `rebaseSiblings: false`: only `readAck` can prove the
 * revision is the one this write produced.
 *
 * A `retry` carries the response's parsed `Retry-After` as `retryAfterMs`, else
 * `DEFAULT_RETRY_AFTER_MS`. The retry arms run before the conflict/reject arms: the server is not
 * refusing the write, so it must never fall through to `reject` and revert a live optimistic
 * write. A 401 (expired session) is undelivered rather than retried: `submit` throws, so the
 * coordinator leaves the intent `queued` for the next flush after the session is renewed, as it
 * does for a 403 `session_user_mismatch` the transport throws. `allowConflict` is `false` for
 * creates: a create never carries `expected_revision`, so a 409 conflict cannot occur there; a
 * conflict is never silently applied (invariant I4).
 */
export function toServerResult<V>(
  response: MutationResponse,
  mutation: EntityMutationAdapter,
  opts: { allowConflict: boolean }
): ServerResult<V> {
  if (response.status >= 200 && response.status < 300) {
    const ack = mutation.readAck?.(response.body);
    if (ack !== undefined) {
      return {
        type: 'ack',
        serverRevision: ack.serverRevision,
        rebaseSiblings: ack.rebaseSiblings,
      };
    }
    const serverRevision = mutation.readRevision(response.body);
    return serverRevision === undefined
      ? { type: 'reject' }
      : { type: 'ack', serverRevision, rebaseSiblings: false };
  }

  if (RETRYABLE_STATUSES.has(response.status)) {
    return { type: 'retry', retryAfterMs: response.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS };
  }

  const conflict =
    opts.allowConflict && response.status === 409
      ? mutation.readConflict(response.body)
      : undefined;
  if (conflict !== undefined) {
    // A snapshot that is not a row cannot be shown or resolved: an unrecognised conflict.
    const { currentValue } = conflict;
    if (typeof currentValue !== 'object' || currentValue === null || Array.isArray(currentValue)) {
      return { type: 'reject' };
    }
    return {
      type: 'conflict',
      currentRevision: conflict.currentRevision,
      currentValue: currentValue as V,
    };
  }

  return { type: 'reject' };
}

/**
 * An IntentSubmitPort over an HTTP mutation API. The intent's `change` is the PATCH body;
 * `expected_revision` carries the causal base (invariant I3) and `intent_id` makes the request
 * idempotent against retries. The server's verdict becomes a ServerResult the machine applies: ack
 * advances to the returned revision, a revision mismatch surfaces the authoritative snapshot as a
 * conflict (never silently applied, invariant I4), a transient status retries (see
 * `toServerResult`), and any other refusal rejects, including an `options.mutation` callback that
 * throws. A rejection from `send` propagates, as a transport failure the coordinator requeues; so
 * does a 401: the server never evaluated the write, so it stays queued instead of being
 * reverted. The entity-specific routing/envelope lives in `options.mutation`; the mapping from HTTP
 * outcome to ServerResult is `toServerResult` above.
 */
export function createHttpIntentSubmitPort<V extends object>(
  options: HttpSubmitPortOptions
): IntentSubmitPort<V> {
  const { send, workspaceId, mutation } = options;
  return {
    async submit(it: Intent<Partial<V>>): Promise<ServerResult<V>> {
      // A create intent POSTs the full entity: `entityId` is the client-assigned id so the
      // synced row reconciles to the same intent; `intent_id` keeps the replay idempotent.
      // Everything else is a field update PATCH against an existing entity.
      const create = it.auditLabel === mutation.createAuditLabel;
      const change = it.change as Record<string, unknown>;
      // Only `send` is transport. The adapter's callbacks run on this client, so one that
      // throws (a path builder on a missing field, a reader on a 204/null body) throws the same way on
      // every attempt: a malformed request or response, not "offline". It rejects the intent,
      // recorded, instead of reaching the coordinator's requeue path and holding every later write.
      let request: Parameters<MutationSender>[0] | undefined;
      try {
        if (create) {
          const path = mutation.createPath(workspaceId, change);
          request =
            path === undefined
              ? undefined
              : { method: 'POST', path, body: { ...change, id: it.entityId, intent_id: it.id } };
        } else {
          request = {
            method: 'PATCH',
            path: mutation.updatePath(workspaceId, it.entityId),
            body: { ...change, expected_revision: it.expectedRevision, intent_id: it.id },
          };
        }
      } catch {
        return { type: 'reject' };
      }
      if (request === undefined) return { type: 'reject' };
      const response = await send(request);
      // An expired session is not a refusal of this write. Thrown outside the try below so
      // it reaches the coordinator's requeue path instead of becoming a reject.
      if (response.status === 401) {
        throw new Error('mutation not delivered: 401 Unauthorized (session expired)');
      }
      try {
        // Creates never carry expected_revision, so a 409 conflict cannot occur there.
        return toServerResult<V>(response, mutation, { allowConflict: !create });
      } catch {
        return { type: 'reject' };
      }
    },
  };
}

/**
 * Route each intent to a per-entity submit port by its audit label. A single coordinator
 * owns one intent log for every optimistic entity (task ids and comment ids are disjoint UUIDs), so
 * the only entity-specific seam at submit time is which API the intent speaks to: `byLabel[label]`
 * wins when present, else `fallback` (the task adapter handles every `task.*` label). This keeps the
 * coordinator and its log entity-agnostic while each entity POSTs/PATCHes its own route/envelope.
 */
export function createDispatchingSubmitPort<V extends object>(
  fallback: IntentSubmitPort<V>,
  byLabel: Readonly<Record<string, IntentSubmitPort<V>>>
): IntentSubmitPort<V> {
  return {
    submit(it: Intent<Partial<V>>): Promise<ServerResult<V>> {
      return (byLabel[it.auditLabel] ?? fallback).submit(it);
    },
  };
}

export interface SyncBackSinkOptions {
  /**
   * The audit label of the overlaid table's create intents; match
   * `EntityOverlayDescriptor.createAuditLabel`. A completed snapshot (`snapshot-end`) collects only
   * confirmed creates that carry it. Absent: it collects any confirmed create of the coordinator,
   * unless the coordinator also serves another overlaid table through a sync-back sink, when it
   * collects nothing and warns, since it cannot tell that table's creates apart.
   */
  createAuditLabel?: string;
  /** The overlaid table's entity key column; match `EntityOverlayDescriptor.idColumn`. Default `'id'`. */
  idColumn?: string;
  /** The store table whose authoritative upserts drive the overlay handoff. */
  overlayTable: string;
  /** The overlaid table's monotonic version column; match `EntityOverlayDescriptor.revisionColumn`. Default `'revision'`. */
  revisionColumn?: string;
  /**
   * The ids of this table's rows in the `base` the coordinator was created with, all of them; `[]`
   * when none is. Needed when the coordinator also serves another overlaid table: a base row does
   * not say which table it came from, so a `reset` of this one could not tell which seeded rows to
   * drop. Without it such a `reset` is refused, and nothing of its batch is applied, while the
   * coordinator holds a seeded row that no sink has declared or been delivered. Not needed when the
   * coordinator serves this table alone, or was created without `base`.
   */
  seededIds?: ReadonlyArray<string>;
}

function syncableRow(
  change: RowChange,
  idColumn: string,
  revisionColumn: string
): { revision: number; row: Record<string, unknown> } | undefined {
  if (change.op !== 'upsert') return undefined;
  const revision = change.row[revisionColumn];
  const id = change.row[idColumn];
  if (typeof id !== 'string') return undefined;
  // An authoritative row should always carry a numeric revision; without one we cannot decide the
  // handoff from confirm to sync, so skip the applySync call (the base table still reconciles below).
  if (typeof revision !== 'number' || !Number.isFinite(revision)) return undefined;
  return { revision, row: change.row };
}

/**
 * The overlaid tables each coordinator serves through a sync-back sink, each with the entities whose
 * base rows are known to be that table's: declared as seeded, or handed over by its sink.
 */
const servedTables = new WeakMap<object, Map<string, Set<EntityId>>>();

/** A snapshot of the overlaid table that a `reset` started and no `snapshot-end` has closed yet. */
interface SnapshotTracking {
  /** The entities the snapshot has delivered so far. */
  readonly delivered: Set<EntityId>;
  /**
   * The entities whose create was confirmed when the `reset` arrived: the creates the completed
   * snapshot may collect. Undefined when the coordinator serves other overlaid tables and the sink
   * has no `createAuditLabel` to tell their creates apart.
   */
  readonly eligible: ReadonlySet<EntityId> | undefined;
}

/**
 * Wrap a store SyncSink so authoritative rows of the overlaid table also drive the coordinator's
 * `applySyncBatch`: reconcile the overlay base to every upsert's synced value/revision in one call
 * and GC any confirmed intent whose serverRevision has now landed (the sync handoff, invariant
 * I5). The batch is then forwarded unchanged to the underlying sink, so the base store table
 * reconciles as it would without the wrapper. A hard delete of an overlaid row is handed on in
 * batch order too: it drops the coordinator's base row for it, so that map does not keep every row
 * ever synced, and an entity the batch leaves deleted loses its confirmed intents, durably (a
 * confirmed create whose row the feed never delivers would otherwise overlay a row the server does
 * not have); an upsert earlier in the batch than the entity's delete is not adopted, one after it
 * is. A `reset` drops every base row and collects no intent: the snapshot after it may continue in
 * later batches, so an entity missing from this one may still arrive. The sink records the
 * entities the snapshot delivers, and its `snapshot-end` collects the confirmed intents of every
 * entity whose create was confirmed before the `reset` arrived and that the snapshot did not
 * deliver, as a delete would. The record is in memory: after a reload, or a second `reset`, only a
 * snapshot that a `reset` since then started is judged (see `RowChange`). Other tables pass
 * straight through. The overlaid table is the caller's to name (`overlayTable`).
 *
 * The confirmed creates of the entities a batch leaves deleted, or that a snapshot it completes
 * did not deliver, are collected in memory and from `intents` before `base` writes the batch, so a
 * crash after `base` has written it cannot leave such a create showing a row the server does not
 * have; the entities' other confirmed intents go with the rest of the batch, after `base`. When
 * deleting them from `intents` fails, `applyChanges` rejects before `base` runs and they stay in
 * memory too, so the batch delivered again collects them.
 *
 * `base` writes the table the SQL overlay reads; `createBaseTableSink` is a `base` that applies the
 * coordinator's revision, delete and reset rules to that table. `base` runs first, and the
 * coordinator adopts the batch only once it has resolved. If `base` throws, the coordinator does
 * not adopt it and `applyChanges` rejects; `createBaseTableSink` writes a batch in one
 * transaction, so both bases are then as they were. Only the confirmed creates collected before
 * `base` ran are gone: the batch has shown that their rows are not on the server. Over
 * `createBaseTableSink`, which refuses a batch the coordinator would
 * throw on, the coordinator step can fail only in removing the intents it collected from
 * `intents`: its base has adopted the batch by then, so the two bases agree, and `applyChanges`
 * rejects. Those rows stay in `intents` until a batch collects them again after the next boot has
 * loaded them. Delivering a batch again is safe with `createBaseTableSink`: it rewrites a row it
 * holds at the same revision with the same values and keeps a newer one.
 *
 * Every upsert and delete in the batch is collected and `applySyncBatch` is called once, so the
 * whole batch reconciles against a single copy of the base map. Applying row by row would copy the
 * full base map per row: O(current base size) per row, O(n²) to ingest a table of n rows.
 */
export function createSyncBackSink<V extends object>(
  base: SyncSink,
  coordinator: Pick<WritePathCoordinator<V>, 'applySyncBatch'>,
  options: SyncBackSinkOptions
): SyncSink {
  const overlayTable = options.overlayTable;
  const idColumn = options.idColumn ?? 'id';
  const revisionColumn = options.revisionColumn ?? 'revision';
  const createAuditLabel = options.createAuditLabel;
  let served = servedTables.get(coordinator);
  if (served === undefined) {
    served = new Map();
    servedTables.set(coordinator, served);
  }
  const tables = served;
  // The entities of this table's base rows, so a `reset` drops only those when the coordinator
  // serves other tables too. Alone on its coordinator, a sink drops every row instead, which also
  // covers rows the coordinator was seeded with.
  const synced = tables.get(overlayTable) ?? new Set<EntityId>();
  tables.set(overlayTable, synced);
  for (const id of options.seededIds ?? []) synced.add(id as EntityId);
  let snapshot: SnapshotTracking | undefined;

  // Refuses a `reset` that could not tell which of the coordinator's seeded rows are this table's.
  function assertSeededRowsOwned(): void {
    if (tables.size === 1 || options.seededIds !== undefined) return;
    const owned = [...tables.values()];
    if (seededRowEntities(coordinator).every((id) => owned.some((ids) => ids.has(id)))) return;
    throw new Error(
      `[sync-back] a reset of "${overlayTable}" cannot tell which rows of its coordinator's base are its own, since the coordinator also serves ${otherTables()}; set seededIds to the ids of the "${overlayTable}" rows the base was seeded with`
    );
  }

  function otherTables(): string {
    return [...tables.keys()].filter((name) => name !== overlayTable).join(', ');
  }

  // Read when a `reset` arrives, by which time the application has built all its sinks.
  function startSnapshot(): SnapshotTracking {
    const scoped = createAuditLabel !== undefined || tables.size === 1;
    return {
      delivered: new Set(),
      eligible: scoped ? confirmedCreateEntities(coordinator, createAuditLabel) : undefined,
    };
  }

  // The eligible creates a completed snapshot did not deliver.
  function omittedBy(completed: SnapshotTracking): ReadonlyArray<EntityId> {
    if (completed.eligible === undefined) {
      console.warn(
        `[sync-back] a snapshot of "${overlayTable}" ended, but its coordinator also serves ${otherTables()}; set createAuditLabel so a snapshot collects the confirmed creates it omits`
      );
      return [];
    }
    const { delivered } = completed;
    return [...completed.eligible].filter((id) => !delivered.has(id));
  }

  return {
    async applyChanges(table, changes) {
      if (table !== overlayTable) {
        await base.applyChanges(table, changes);
        return;
      }
      // Read the batch in order: the snapshot it continues or starts, the entities it leaves
      // deleted, and those a snapshot it completes did not deliver. A `reset` empties the table,
      // so what came before it in the batch no longer counts.
      let tracking = snapshot;
      const deleted = new Set<EntityId>();
      const omitted = new Set<EntityId>();
      for (const change of changes) {
        switch (change.op) {
          case 'reset':
            assertSeededRowsOwned();
            tracking = startSnapshot();
            deleted.clear();
            omitted.clear();
            break;
          case 'snapshot-end':
            if (tracking !== undefined) for (const id of omittedBy(tracking)) omitted.add(id);
            tracking = undefined;
            break;
          case 'upsert': {
            const id = change.row[idColumn];
            if (typeof id !== 'string') break;
            tracking?.delivered.add(id as EntityId);
            deleted.delete(id as EntityId);
            omitted.delete(id as EntityId);
            break;
          }
          case 'delete': {
            const id = change.key[idColumn];
            if (typeof id !== 'string') break;
            tracking?.delivered.delete(id as EntityId);
            deleted.add(id as EntityId);
            break;
          }
        }
      }
      const gone = omitted.size === 0 ? deleted : new Set([...deleted, ...omitted]);
      if (gone.size > 0) await collectConfirmedCreates(coordinator, gone);
      // Write the authoritative base row to PGlite first, then GC the confirmed intent. The overlay
      // (intent log) and the base row are two separate PGlite writes a projection re-query can
      // interleave: GC first would open a window with neither overlay nor base, and the row would
      // flicker to empty. Base-first guarantees the projection always sees base or overlay across
      // the handoff, preserving I1/I5 (no flicker). The entities whose creates were collected above
      // have no row once this write lands.
      await base.applyChanges(table, changes);
      snapshot = tracking;
      // A `reset` empties the store table, so rows before the last one are gone and the
      // coordinator base drops them too; only what follows it is adopted.
      const lastReset = changes.findLastIndex((change) => change.op === 'reset');
      if (lastReset >= 0) {
        removeSyncedRows(coordinator, tables.size === 1 ? undefined : new Set(synced));
        synced.clear();
      }
      let unusable = 0;
      const entries = changes.flatMap((change, index): ReadonlyArray<SyncBaseEntry<V>> => {
        if (index < lastReset || change.op === 'reset' || change.op === 'snapshot-end') return [];
        if (change.op === 'delete') {
          const id = change.key[idColumn];
          return typeof id === 'string' ? [{ entityId: id as EntityId, deleted: true }] : [];
        }
        const synced = syncableRow(change, idColumn, revisionColumn);
        if (synced === undefined) {
          unusable += 1;
          return [];
        }
        return [
          {
            entityId: synced.row[idColumn] as EntityId,
            value: synced.row as unknown as V,
            revision: synced.revision,
          },
        ];
      });
      // An entity a completed snapshot omitted is gone from the server's feed, as if deleted.
      for (const entityId of omitted) entries.push({ entityId, deleted: true });
      if (unusable > 0) {
        console.warn(
          `[sync-back] ${unusable} upsert(s) for "${overlayTable}" lack a string "${idColumn}" or numeric "${revisionColumn}" and were not handed to the overlay; set idColumn/revisionColumn to match the table`
        );
      }
      await coordinator.applySyncBatch(entries);
      for (const entry of entries) {
        if ('deleted' in entry) synced.delete(entry.entityId);
        else synced.add(entry.entityId);
      }
    },
  };
}

/** One overlaid entity's slot in a `createSyncBackSinks` list: its own coordinator plus the
 * store table its authoritative upserts land in. Unlike the single-entity `SyncBackSinkOptions`,
 * `overlayTable` is required here: a list of N entities has no sensible "default" table. */
export interface SyncBackSinkEntry<V extends object> {
  coordinator: Pick<WritePathCoordinator<V>, 'applySyncBatch'>;
  /** Audit label of this table's create intents; see `SyncBackSinkOptions.createAuditLabel`. */
  createAuditLabel?: string;
  /** Entity key column of this table; default `'id'`. */
  idColumn?: string;
  overlayTable: string;
  /** Version column of this table; default `'revision'`. */
  revisionColumn?: string;
  /** The ids of this table's seeded base rows; see `SyncBackSinkOptions.seededIds`. */
  seededIds?: ReadonlyArray<string>;
}

/**
 * The list-form `createSyncBackSink` for N overlaid entities: fold the single-entity wrapper over
 * `base` once per entry instead of hand-nesting `createSyncBackSink(createSyncBackSink(...))` at the
 * call site. Each entry carries its own coordinator reference. Entries may share one coordinator
 * instance (an app's tasks and comments can: one coordinator owns one intent log for every
 * optimistic entity, per `createDispatchingSubmitPort`'s doc comment above), but the list shape
 * stays per-entity so an entity with a distinct coordinator needs no new API.
 *
 * The fold preserves every invariant of the single-entity sink: the underlying `base` sink always
 * sits at the bottom of the resulting closure chain, so the authoritative row is written to PGlite
 * exactly once per `applyChanges` call and always before any entry's `applySync` (no
 * neither-overlay-nor-base flicker). Each entry only reacts to its own `overlayTable`, so entries
 * never race or interfere with each other and list order is semantically irrelevant.
 */
export function createSyncBackSinks<V extends object>(
  base: SyncSink,
  entries: ReadonlyArray<SyncBackSinkEntry<V>>
): SyncSink {
  return entries.reduce<SyncSink>(
    (sink, entry) =>
      createSyncBackSink(sink, entry.coordinator, {
        overlayTable: entry.overlayTable,
        ...(entry.createAuditLabel !== undefined && { createAuditLabel: entry.createAuditLabel }),
        ...(entry.idColumn !== undefined && { idColumn: entry.idColumn }),
        ...(entry.revisionColumn !== undefined && { revisionColumn: entry.revisionColumn }),
        ...(entry.seededIds !== undefined && { seededIds: entry.seededIds }),
      }),
    base
  );
}

/**
 * What a boot did to the stored intent log, given to {@link BootCoordinatorOptions.onBootReport}.
 * The rows counted in `schema.quarantined` and `quarantinedAtLoad` were moved to the intent
 * quarantine and are not in the coordinator's log: `readQuarantinedIntents` reads them, so the
 * application can show "N changes could not be restored" and let the user export or dismiss them.
 */
export interface BootReport {
  /**
   * Intent rows that failed the row contract when the log was rehydrated, after any schema boot
   * (for example a `status` this version does not know), moved to the quarantine.
   */
  readonly quarantinedAtLoad: number;
  /**
   * With `schema`: the stale-schema check, which says whether the local tables were discarded and
   * why (`reason`), how many intents were preserved (`preservedIntents`) and how many went to the
   * quarantine (`quarantined`). Null without `schema`.
   */
  readonly schema: StaleSchemaCheck | null;
}

export interface BootCoordinatorOptions<V extends object> {
  /**
   * Seed authoritative base rows (keyed by raw entity id) the rehydrated overlay sits over. When the
   * rows come from several tables, tell each table's sync-back sink which are its own
   * (`SyncBackSinkOptions.seededIds`).
   */
  base?: Readonly<Record<string, BaseRow<V>>>;
  engine: PgliteEngine;
  /**
   * Told once what the boot did to the stored intent log, after the rehydrate and before the
   * coordinator is built or anything is flushed. A throw fails the boot, which leaves the store as
   * the rehydrate left it. Absent: the outcome is not reported; the quarantine can still be read.
   */
  onBootReport?: (report: BootReport) => void;
  /**
   * Told when the flush at the end of a boot with `schema` rejects, and passed on as
   * {@link CoordinatorOptions.onFlushError} for the coordinator's own delayed flushes. Absent: the
   * error is dropped, and the writes stay queued for the next flush.
   */
  onFlushError?: (error: unknown) => void;
  /** Passed on as {@link CoordinatorOptions.onSubmitError}. Absent: a submit's error is dropped. */
  onSubmitError?: (intentId: IntentId, error: unknown) => void;
  /**
   * Passed on as {@link CoordinatorOptions.retryAttemptCap}. Absent: `DEFAULT_RETRY_ATTEMPT_CAP`.
   */
  retryAttemptCap?: number;
  /**
   * Schedules the coordinator's delayed load-shed re-flush; passed on as
   * {@link CoordinatorOptions.scheduleRetry}. Absent: `setTimeout`.
   */
  scheduleRetry?: (fn: () => void, delayMs: number) => void;
  /**
   * Boot the schema too. Absent: the caller has already loaded the schema and `bootCoordinator`
   * only rehydrates the log. Given, the engine's schema is not loaded yet, and boot runs in order:
   * one transaction holding `discardStaleSchema` (a stamped version lower than this schema's, or
   * the same version with a different DDL hash, drops the local tables; an unparseable intent row
   * is copied to the quarantine first), the schema load, a re-insert of the intents the discard
   * preserved and the new version stamp; then the rehydrate below, then a `flush` of the queued
   * writes that is not awaited (a failure goes to `onFlushError` and leaves them queued for the
   * next flush, as for the coordinator's own retry replay). A boot interrupted, or failing, inside
   * the transaction leaves the previous schema, its intent log, the quarantine and the owner stamp
   * for the next boot. A store stamped with a higher version than this schema's was written by a
   * newer version of the application: the boot throws `SchemaDowngradeError` and nothing is
   * dropped, loaded or sent.
   */
  schema?: ClientSchema;
  submit: IntentSubmitPort<V>;
  /**
   * Take over a store that belongs to another user: the application's explicit choice after a boot
   * failed with `StoreOwnerError`. In the schema transaction, every table of `schema` and of the
   * store's earlier schema versions, the intent quarantine and the owner stamp are dropped, that
   * user's unsent writes with them, before `userId` adopts the empty store; nothing of theirs is
   * loaded or sent. A store of `userId`, or one without an owner, boots as without it. Needs
   * `schema`. It is refused with `StoreOwnerError` too, and deletes nothing, when the store predates
   * the table inventory and holds a table `schema` does not define: open another `dataDir`, or
   * remove this one with `removeDataDir`.
   */
  takeOver?: true;
  /** Passed on as {@link CoordinatorOptions.trace}. Absent: the coordinator traces nothing. */
  trace?: TraceSettings;
  /**
   * The user this store belongs to. The first boot stamps it in `statebloom_meta`, and so does
   * the first boot of a store that has no stamp yet (one created before the stamp existed). A boot
   * whose user differs from the stamp throws `StoreOwnerError` before any intent is loaded
   * or flushed, and deletes nothing. The check runs with or without `schema`: without it, the
   * stamp table is created if the caller's schema load did not create it.
   */
  userId: string; // parse-once-exempt: the application's opaque user id, compared for equality only
  /** The workspace this store was booted for. Scopes the rehydrate, stamps every insert,
   * and is what `evictWorkspace` matches. See {@link CoordinatorOptions.workspaceId}. */
  workspaceId: WorkspaceId;
}

/**
 * Boot the write-path coordinator with its durable state rehydrated from PGlite: `loadIntents`
 * reads the persisted intent log (queued/pending overlays survive reload) and seeds the in-memory
 * machine, `loadConflicts` rebuilds the surfaced-conflict list from the durable `conflict_snapshot`
 * (so a conflict awaiting the user's decision survives a reload/crash), and
 * `createPgliteIntentPersistence` keeps writing every subsequent transition through. A row that
 * fails the row contract is moved to the intent quarantine instead. The result is a coordinator
 * whose optimistic, not-yet-confirmed writes and unresolved conflicts are visible immediately after
 * a reload, before any new sync arrives. The rehydrate deletes the workspace's superseded and
 * abandoned rows, and the boot then runs the coordinator's `gc` once, so a confirmed write the seed
 * `base` has already caught up with is collected too. With `schema`, it also discards a stale local
 * schema, restores the intents that discard preserved and flushes at the end of the boot. Before any of
 * that it checks the store's owner (see {@link BootCoordinatorOptions.userId}). What the boot
 * preserved, discarded and quarantined goes to {@link BootCoordinatorOptions.onBootReport}.
 */
export async function bootCoordinator<V extends object>(
  options: BootCoordinatorOptions<V>
): Promise<WritePathCoordinator<V>> {
  const {
    engine,
    submit,
    base,
    onBootReport,
    onFlushError,
    onSubmitError,
    retryAttemptCap,
    scheduleRetry,
    schema,
    takeOver,
    trace,
    userId,
    workspaceId,
  } = options;
  const persistence = createPgliteIntentPersistence<V>(engine, workspaceId);
  let check: StaleSchemaCheck | null = null;
  if (schema) check = await bootSchema(engine, schema, userId, takeOver === true);
  else if (takeOver) throw new Error('[store] takeOver needs the schema whose tables it drops');
  else await engine.transaction((tx) => claimStoreOwner(tx, userId));
  const {
    intents: persisted,
    conflicts,
    rejects,
    quarantined,
  } = await rehydrateLog<V>(engine, workspaceId);
  let log: IntentLog<V> = {
    ...createLog<V>(base),
    intents: [...persisted],
    conflicts: [...conflicts],
    rejects: [...rejects],
  };
  // An intent persisted as `pending` has been handed to the submit port at least once: it was
  // mid-flush when the worker died (marked pending before the transport await, server result
  // persisted after), or a submit failed in transport or answered `retry`, which leaves the row
  // `pending` while the intent is queued again in memory. flush() is queued-only and nothing else
  // can transition a rehydrated pending intent (requeue only fires from an in-flight catch, GC
  // excludes pending, there is no cancel), so it would stick forever: a phantom queued-writes
  // indicator and an overlay that masks all future authoritative updates. Submits are idempotent
  // via intent_id, so pending is normalized to queued on boot, in memory only, so the first flush
  // after boot replays it (it then confirms or surfaces a reject/conflict). `requeue` marks it
  // sent, so a later write queues behind it instead of superseding it. The row stays `pending`,
  // so a second crash before that flush still leaves it replayable and marked sent.
  for (const it of persisted.filter((i) => i.status === 'pending')) {
    log = requeue(log, it.id);
  }
  onBootReport?.({ schema: check, quarantinedAtLoad: quarantined });
  const coordinator = createWritePathCoordinator<V>({
    persistence,
    submit,
    initial: log,
    workspaceId,
    ...(onFlushError ? { onFlushError } : {}),
    ...(onSubmitError ? { onSubmitError } : {}),
    ...(retryAttemptCap === undefined ? {} : { retryAttemptCap }),
    ...(scheduleRetry ? { scheduleRetry } : {}),
    ...(trace ? { trace } : {}),
  });
  await coordinator.gc();
  if (schema) {
    // Not awaited: boot must not wait on the network. A rejection means `flush()` itself threw
    // (persistence I/O), which goes to `onFlushError`; the writes stay queued and the next flush
    // trigger replays them. The owner check above makes every rehydrated write this boot user's own.
    void coordinator.flush().catch((error: unknown) => onFlushError?.(error));
  }
  return coordinator;
}

export interface WipeStoreOptions<V extends object> {
  /** The coordinator `bootCoordinator` returned for this store. */
  coordinator: WritePathCoordinator<V>;
  engine: PgliteEngine;
  /** The schema the store was booted with: its tables are the ones dropped. */
  schema: ClientSchema;
  /** The workspace the store was booted for. */
  workspaceId: WorkspaceId;
}

/**
 * Delete a store's data, for sign-out: what a store core runs for a `wipe` request. The
 * coordinator's log is emptied first, in memory and durably, and a flush parked on a submit
 * abandons its batch when the submit settles (the eviction path, `evictWorkspace`), so no write is
 * sent or persisted again after this starts. Then one transaction drops every table of `schema` and
 * of the store's earlier schema versions, `intents` among them, the intent quarantine and the owner
 * stamp, so the next boot adopts its user (`wipeSchema` has the one case where the owner stays). A
 * write already on the wire may still reach the server; its result is dropped.
 *
 * The engine stays open, and the dropped rows' bytes stay in its data directory. A store core closes
 * the engine next, and `StoreHandle.wipe` then removes the directory. A host that calls this without
 * `createStore` closes the engine and calls `removeDataDir` itself.
 */
export async function wipeStore<V extends object>(options: WipeStoreOptions<V>): Promise<void> {
  const { coordinator, engine, schema, workspaceId } = options;
  await coordinator.evictWorkspace(workspaceId, 'revoked');
  await wipeSchema(engine, schema);
}
