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
//  - bootCoordinator: rehydrate the intent log from PGlite via loadIntents and build the
//    coordinator so a reload preserves optimistic, not-yet-confirmed writes.
//
// The HTTP transport is an injected `send` so this stays testable headless and the app supplies the
// real fetch adapter (auth headers, base URL); HTTP never leaks into the store core.

import type { EntityId, WorkspaceId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import type { PgliteEngine } from '../engine.js';
import type { RowChange, SyncSink } from '../sync/sync-source.js';
import { createLog, requeue, type BaseRow, type IntentLog, type ServerResult } from './machine.js';
import {
  createWritePathCoordinator,
  removeSyncedRows,
  type IntentSubmitPort,
  type WritePathCoordinator,
} from './coordinator.js';
import { bootSchema, claimStoreOwner, wipeSchema, type ClientSchema } from '../schema-loader.js';
import type { TraceSettings } from '../trace.js';
import { createPgliteIntentPersistence, loadConflicts, loadIntents, loadRejects } from './store.js';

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
 * the consuming app (e.g. the host app's task/comment adapters).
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
   * Optional: read the ack from a 2xx body when the API reports the revision this intent's write
   * produced separately from the row's current one. A replay's current revision can include a
   * foreign write that landed after the original, and acking there would rebase queued siblings
   * past it. Return `rebaseSiblings: false` for a 2xx that cannot report the produced revision.
   * `undefined` (or no method): `readRevision` decides.
   */
  readAck?(body: unknown): { rebaseSiblings: boolean; serverRevision: number } | undefined;
  /** Read an optimistic-lock conflict's authoritative snapshot from a non-2xx body; `undefined` means not a recognized conflict. */
  readConflict(body: unknown): { currentRevision: number; currentValue: unknown } | undefined;
  /** Read the new server revision from a 2xx body; `undefined` means the machine cannot advance, so reject. */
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
    return serverRevision === undefined ? { type: 'reject' } : { type: 'ack', serverRevision };
  }

  if (RETRYABLE_STATUSES.has(response.status)) {
    return { type: 'retry', retryAfterMs: response.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS };
  }

  const conflict =
    opts.allowConflict && response.status === 409
      ? mutation.readConflict(response.body)
      : undefined;
  if (conflict !== undefined) {
    return {
      type: 'conflict',
      currentRevision: conflict.currentRevision,
      currentValue: conflict.currentValue as V,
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
  /** The overlaid table's entity key column; match `EntityOverlayDescriptor.idColumn`. Default `'id'`. */
  idColumn?: string;
  /** The store table whose authoritative upserts drive the overlay handoff. */
  overlayTable: string;
  /** The overlaid table's monotonic version column; match `EntityOverlayDescriptor.revisionColumn`. Default `'revision'`. */
  revisionColumn?: string;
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
 * Wrap a store SyncSink so authoritative rows of the overlaid table also drive the coordinator's
 * `applySyncBatch`: reconcile the overlay base to every upsert's synced value/revision in one call
 * and GC any confirmed intent whose serverRevision has now landed (the sync handoff, invariant
 * I5). The batch is then forwarded unchanged to the underlying sink, so the base store table
 * reconciles as it would without the wrapper. A hard delete of an overlaid row drops the
 * coordinator's base row for it,
 * so that map does not keep every row ever synced; an upsert earlier in the batch than the entity's
 * delete is not adopted, one after it is. Other tables pass straight through. The overlaid table
 * is the caller's to name (`overlayTable`).
 *
 * Every upsert in the batch is collected and `applySyncBatch` is called once, so the whole batch
 * reconciles against a single copy of the base map. Applying row by row would copy the full base
 * map per row: O(current base size) per row, O(n²) to ingest a table of n rows.
 */
export function createSyncBackSink<V extends object>(
  base: SyncSink,
  coordinator: Pick<WritePathCoordinator<V>, 'applySyncBatch'>,
  options: SyncBackSinkOptions
): SyncSink {
  const overlayTable = options.overlayTable;
  const idColumn = options.idColumn ?? 'id';
  const revisionColumn = options.revisionColumn ?? 'revision';
  return {
    async applyChanges(table, changes) {
      // Write the authoritative base row to PGlite first, then GC the confirmed intent. The overlay
      // (intent log) and the base row are two separate PGlite writes a projection re-query can
      // interleave: GC first would open a window with neither overlay nor base, and the row would
      // flicker to empty. Base-first guarantees the projection always sees base or overlay across
      // the handoff, preserving I1/I5 (no flicker).
      await base.applyChanges(table, changes);
      if (table === overlayTable) {
        // Batch index of each entity's last delete: the entity ends the batch deleted
        // unless an upsert follows it, as when a row is re-created.
        const lastDelete = new Map<string, number>();
        // A `reset` empties the store table, so rows before the last one are gone and the
        // coordinator base drops them too; only what follows it is adopted.
        const lastReset = changes.findLastIndex((change) => change.op === 'reset');
        if (lastReset >= 0) removeSyncedRows(coordinator, 'all');
        changes.forEach((change, index) => {
          if (index < lastReset) return;
          const id = change.op === 'delete' ? change.key[idColumn] : undefined;
          if (typeof id === 'string') lastDelete.set(id, index);
        });
        if (lastDelete.size > 0) {
          removeSyncedRows(coordinator, [...lastDelete.keys()] as EntityId[]);
        }
        let unusable = 0;
        const entries = changes.flatMap((change, index) => {
          if (index < lastReset) return [];
          const synced = syncableRow(change, idColumn, revisionColumn);
          if (synced === undefined) {
            if (change.op === 'upsert') unusable += 1;
            return [];
          }
          const id = synced.row[idColumn] as EntityId;
          if ((lastDelete.get(id) ?? -1) > index) return [];
          return [{ entityId: id, value: synced.row as unknown as V, revision: synced.revision }];
        });
        if (unusable > 0) {
          console.warn(
            `[sync-back] ${unusable} upsert(s) for "${overlayTable}" lack a string "${idColumn}" or numeric "${revisionColumn}" and were not handed to the overlay; set idColumn/revisionColumn to match the table`
          );
        }
        await coordinator.applySyncBatch(entries);
      }
    },
  };
}

/** One overlaid entity's slot in a `createSyncBackSinks` list: its own coordinator plus the
 * store table its authoritative upserts land in. Unlike the single-entity `SyncBackSinkOptions`,
 * `overlayTable` is required here: a list of N entities has no sensible "default" table. */
export interface SyncBackSinkEntry<V extends object> {
  coordinator: Pick<WritePathCoordinator<V>, 'applySyncBatch'>;
  /** Entity key column of this table; default `'id'`. */
  idColumn?: string;
  overlayTable: string;
  /** Version column of this table; default `'revision'`. */
  revisionColumn?: string;
}

/**
 * The list-form `createSyncBackSink` for N overlaid entities: fold the single-entity wrapper over
 * `base` once per entry instead of hand-nesting `createSyncBackSink(createSyncBackSink(...))` at the
 * call site. Each entry carries its own coordinator reference. Entries may share one coordinator
 * instance (the host app's tasks and comments do: one coordinator owns one intent log for every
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
        ...(entry.idColumn !== undefined && { idColumn: entry.idColumn }),
        ...(entry.revisionColumn !== undefined && { revisionColumn: entry.revisionColumn }),
      }),
    base
  );
}

export interface BootCoordinatorOptions<V extends object> {
  /** Seed authoritative base rows (keyed by raw entity id) the rehydrated overlay sits over. */
  base?: Readonly<Record<string, BaseRow<V>>>;
  engine: PgliteEngine;
  /**
   * Schedules the coordinator's delayed load-shed re-flush; passed on as
   * {@link CoordinatorOptions.scheduleRetry}. Absent: `setTimeout`.
   */
  scheduleRetry?: (fn: () => void, delayMs: number) => void;
  /**
   * Boot the schema too. Absent: the caller has already loaded the schema and `bootCoordinator`
   * only rehydrates the log. Given, the engine's schema is not loaded yet, and boot runs in order:
   * one transaction holding `discardStaleSchema` (a stamped version or DDL hash that differs from
   * this schema drops the local tables), the schema load, a re-insert of the intents the discard
   * preserved and the new version stamp; then the rehydrate below, then a `flush` of the queued
   * writes that is not awaited (a failure leaves them queued for the next flush, as for the
   * coordinator's own retry replay). A boot interrupted, or failing, inside the transaction leaves
   * the previous schema, its intent log and its owner stamp for the next boot.
   */
  schema?: ClientSchema;
  submit: IntentSubmitPort<V>;
  /**
   * Take over a store that belongs to another user: the application's explicit choice after a boot
   * failed with `StoreOwnerError`. In the schema transaction, every table of `schema` and the owner
   * stamp are dropped, that user's unsent writes with them, before `userId` adopts the empty store;
   * nothing of theirs is loaded or sent. A store of `userId`, or one without an owner, boots as
   * without it. Needs `schema`, which names the tables to drop.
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
 * `createPgliteIntentPersistence` keeps writing every subsequent transition through. The result is a
 * coordinator whose optimistic, not-yet-confirmed writes and unresolved conflicts are visible
 * immediately after a reload, before any new sync arrives. With `schema`, it also discards a stale
 * local schema, restores the intents that discard preserved and flushes at the end of the boot.
 * Before any of that it checks the store's owner (see {@link BootCoordinatorOptions.userId}).
 */
export async function bootCoordinator<V extends object>(
  options: BootCoordinatorOptions<V>
): Promise<WritePathCoordinator<V>> {
  const { engine, submit, base, scheduleRetry, schema, takeOver, trace, userId, workspaceId } =
    options;
  const persistence = createPgliteIntentPersistence<V>(engine, workspaceId);
  if (schema) await bootSchema(engine, schema, userId, takeOver === true);
  else if (takeOver) throw new Error('[store] takeOver needs the schema whose tables it drops');
  else await engine.transaction((tx) => claimStoreOwner(tx, userId));
  const persisted = await loadIntents<V>(engine, workspaceId);
  const conflicts = await loadConflicts<V>(engine, workspaceId);
  const rejects = await loadRejects<V>(engine, workspaceId);
  let log: IntentLog<V> = {
    ...createLog<V>(base),
    intents: [...persisted],
    conflicts: [...conflicts],
    rejects: [...rejects],
  };
  // An intent persisted as `pending` was mid-flush when the worker died (marked pending
  // before the transport await, server result persisted after). flush() is queued-only and nothing
  // else can transition a rehydrated pending intent (requeue only fires from an in-flight catch, GC
  // excludes pending, there is no cancel), so it would stick forever: a phantom queued-writes
  // indicator and an overlay that masks all future authoritative updates. Submits are idempotent
  // via intent_id, so pending is normalized to queued on boot, in memory and durably, so the first
  // flush after boot replays it (it then confirms or surfaces a reject/conflict), and a second
  // crash before that flush still leaves it replayable.
  for (const it of persisted.filter((i) => i.status === 'pending')) {
    log = requeue(log, it.id);
    await persistence.update(it.id, 'queued');
  }
  const coordinator = createWritePathCoordinator<V>({
    persistence,
    submit,
    initial: log,
    workspaceId,
    ...(scheduleRetry ? { scheduleRetry } : {}),
    ...(trace ? { trace } : {}),
  });
  if (schema) {
    // Not awaited: boot must not wait on the network. A rejection means `flush()` itself threw
    // (persistence I/O); the writes stay queued and the next flush trigger replays them. The owner
    // check above makes every rehydrated write this boot user's own.
    void coordinator.flush().catch(() => {});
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
 * sent or persisted again after this starts. Then one transaction drops every table of `schema`,
 * `intents` among them, and the owner stamp, so the next boot adopts its user. A write already on
 * the wire may still reach the server; its result is dropped.
 */
export async function wipeStore<V extends object>(options: WipeStoreOptions<V>): Promise<void> {
  const { coordinator, engine, schema, workspaceId } = options;
  await coordinator.evictWorkspace(workspaceId);
  await wipeSchema(engine, schema);
}
