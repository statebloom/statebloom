// Production write-path bindings. The write-path coordinator drives the pure intent machine through
// injected ports; this module is the thin layer that satisfies those ports against the real
// infrastructure:
//
//  - createHttpIntentSubmitPort: an IntentSubmitPort over an HTTP mutation API on the
//    application's server. It sends the intent's change + expected_revision (+ intent_id for
//    idempotency) and maps the HTTP outcome to a ServerResult: 200 is ack(new revision), a 409
//    revision mismatch is conflict(authoritative snapshot), a transient status is retry, 401 is
//    undelivered (thrown), and any other refusal is reject.
//  - createSyncBackSink: a SyncSink wrapper that hands every authoritative batch of the overlaid
//    table to the coordinator as well (sync handoff: reconcile base + GC confirmed intents), in the
//    transaction in which the underlying store sink writes the batch when it has one.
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
import {
  isChunked,
  isTransactional,
  type ChunkedSyncSink,
  type RowChange,
  type SyncSink,
  type TransactionalSyncSink,
} from '../sync/sync-source.js';
import {
  createLog,
  requeue,
  type IntentLog,
  type SeedRows,
  type ServerResult,
  type SyncBaseEntry,
} from './machine.js';
import {
  createWritePathCoordinator,
  DEFAULT_RETRY_AFTER_MS,
  findInternals,
  internalsOf,
  type IntentSubmitPort,
  type SyncedBatch,
  type WritePathCoordinator,
} from './coordinator.js';
import {
  bootSchema,
  claimStoreOwner,
  wipeSchema,
  type ClientSchema,
  type EntityTables,
  type StaleSchemaCheck,
} from '../schema-loader.js';
import {
  finishRevocations,
  type FinishedRevocation,
  type FinishedRevocations,
} from '../revocation.js';
import type { OfflineLimit } from '../offline-limit.js';
import type { TraceSettings } from '../trace.js';
import { idKey } from '../id-key.js';
import { createPgliteIntentPersistence, rehydrateLog } from './store.js';
import { ensureIntentsTable } from './table.js';
import { DROP_STAGED_ROWS } from '../store-tables.js';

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

/** Statuses that mean "the server did not evaluate this write": a timeout, a rate limit,
 * a gateway failure, or an unavailable service. The write is replayed, never reverted. */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([408, 429, 502, 503, 504]);

/** The injected HTTP call: issue a mutation request and resolve its (already-parsed) response. */
export type MutationSender = (request: {
  body: Record<string, unknown>;
  method: 'PATCH' | 'POST';
  path: string;
  /** Aborted when the coordinator gives the request up: pass it to `fetch`. */
  signal?: AbortSignal;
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
 * | 429                                     | `retry` with `rateLimited`                          |
 * | 408, 502, 503 without code, 504         | `retry`                                             |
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
    return {
      type: 'retry',
      retryAfterMs: response.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS,
      ...(response.status === 429 && { rateLimited: true }),
    };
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
 * `toServerResult`), and any other refusal rejects. An `options.mutation` callback that throws, and a
 * 2xx response in which it reads no revision, reject too, and are logged with `console.error`. A
 * rejection from `send` propagates, as a transport failure the coordinator requeues; so
 * does a 401: the server never evaluated the write, so it stays queued instead of being
 * reverted. The entity-specific routing/envelope lives in `options.mutation`; the mapping from HTTP
 * outcome to ServerResult is `toServerResult` above.
 */
export function createHttpIntentSubmitPort<V extends object>(
  options: HttpSubmitPortOptions
): IntentSubmitPort<V> {
  const { send, workspaceId, mutation } = options;
  return {
    async submit(it: Intent<Partial<V>>, signal?: AbortSignal): Promise<ServerResult<V>> {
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
      } catch (error) {
        reportAdapter(create ? 'createPath' : 'updatePath', it.auditLabel, error);
        return { type: 'reject' };
      }
      if (request === undefined) return { type: 'reject' };
      const response = await send(signal === undefined ? request : { ...request, signal });
      // An expired session is not a refusal of this write. Thrown outside the try below so
      // it reaches the coordinator's requeue path instead of becoming a reject.
      if (response.status === 401) {
        throw new Error('mutation not delivered: 401 Unauthorized (session expired)');
      }
      const accepted = response.status >= 200 && response.status < 300;
      try {
        // Creates never carry expected_revision, so a 409 conflict cannot occur there.
        const result = toServerResult<V>(response, mutation, { allowConflict: !create });
        if (!accepted || result.type !== 'reject') return result;
        throw new Error(`no revision in a response of status ${response.status}`);
      } catch (error) {
        reportAdapter(accepted ? 'readAck or readRevision' : 'readConflict', it.auditLabel, error);
        return { type: 'reject' };
      }
    },
  };
}

/**
 * Logs a failure of one of the application's `callbacks`: it lists as refused a write the server may
 * have accepted, and nothing else would say why. Without the write's change and the response's body.
 */
function reportAdapter(callbacks: string, auditLabel: string, error: unknown): void {
  console.error(
    '[submit] %s of the mutation adapter failed, so a %s write is listed as refused:',
    callbacks,
    auditLabel,
    error
  );
}

/**
 * Route each intent to a submit port by the table it writes to (`entityTable`). A single coordinator
 * owns one intent log for every optimistic entity, so the only entity-specific seam at submit time is
 * which API the intent speaks to: `byTable[table]` when present, else `fallback`. A write to a table
 * that a new schema no longer defines is still sent, so keep that table's port in `byTable`, or a
 * `fallback` that can take it.
 */
export function createDispatchingSubmitPort<V extends object>(
  fallback: IntentSubmitPort<V>,
  byTable: Readonly<Record<string, IntentSubmitPort<V>>>
): IntentSubmitPort<V> {
  return {
    submit(it: Intent<Partial<V>>, signal?: AbortSignal): Promise<ServerResult<V>> {
      const own = Object.hasOwn(byTable, it.entityTable) ? byTable[it.entityTable] : undefined;
      return (own ?? fallback).submit(it, signal);
    },
  };
}

export interface SyncBackSinkOptions {
  /** The overlaid table's entity key column; match `EntityOverlayDescriptor.idColumn`. Default `'id'`. */
  idColumn?: string;
  /**
   * The store table whose authoritative upserts drive the overlay handoff. A completed snapshot
   * (`snapshot-end`) collects only confirmed creates whose `entityTable` it is.
   */
  overlayTable: string;
  /** The overlaid table's monotonic version column; match `EntityOverlayDescriptor.revisionColumn`. Default `'revision'`. */
  revisionColumn?: string;
}

/**
 * The entity id of a synced row, as an intent holds it: `intents` keeps ids as text, so the integer a
 * feed sends for an `integer` or `bigint` column is the text that column prints.
 */
function syncedId(row: Record<string, unknown>, idColumn: string): EntityId | undefined {
  const id = row[idColumn];
  if (typeof id === 'string') return id as EntityId;
  return Number.isSafeInteger(id) || typeof id === 'bigint' ? (String(id) as EntityId) : undefined;
}

function syncableRow(
  change: RowChange,
  idColumn: string,
  revisionColumn: string
): { id: EntityId; revision: number; row: Record<string, unknown> } | undefined {
  if (change.op !== 'upsert') return undefined;
  const revision = change.row[revisionColumn];
  const id = syncedId(change.row, idColumn);
  if (id === undefined) return undefined;
  // An authoritative row should always carry a numeric revision; without one we cannot decide the
  // handoff from confirm to sync, so skip the applySync call (the base table still reconciles below).
  if (typeof revision !== 'number' || !Number.isFinite(revision)) return undefined;
  return { id, revision, row: change.row };
}

/** What `TransactionalSyncSink.applyChangesWith` runs beside a batch. */
type AlsoWrite = Parameters<TransactionalSyncSink['applyChangesWith']>[2];

/** A snapshot of the overlaid table that a `reset` started and no `snapshot-end` has closed yet. */
interface SnapshotTracking {
  /**
   * The table's entities whose create was confirmed when the `reset` arrived, by `idKey`: the creates
   * the completed snapshot may collect.
   */
  readonly eligible: ReadonlyMap<string, EntityId>;
  /**
   * The keys of `eligible` the snapshot has not delivered so far. A feed may never send
   * `snapshot-end`, so nothing is kept of the other rows it delivers.
   */
  readonly missing: Set<string>;
}

/**
 * Wrap a store SyncSink so authoritative rows of the overlaid table also drive the coordinator's
 * `applySyncBatch`: reconcile the overlay base to every upsert's synced value/revision in one call
 * and GC any confirmed intent whose serverRevision has now landed (the sync handoff, invariant
 * I5). The batch goes unchanged to the underlying sink, so the base store table
 * reconciles as it would without the wrapper. A hard delete of an overlaid row is handed on in
 * batch order too: it drops the coordinator's base row for it, so that map does not keep every row
 * ever synced, and an entity the batch leaves deleted loses its confirmed intents, durably (a
 * confirmed create whose row the feed never delivers would otherwise overlay a row the server does
 * not have); an upsert earlier in the batch than the entity's delete is not adopted, one after it
 * is. A `reset` drops every base row of the table and collects no intent: the snapshot after it may
 * continue in later batches, so an entity missing from this one may still arrive. The sink records
 * which of the creates confirmed before the `reset` arrived the snapshot delivers, and its
 * `snapshot-end` collects the confirmed intents of every entity whose create it did not
 * deliver, as a delete would. The record is in memory: after a reload, or a second `reset`, only a
 * snapshot that a `reset` since then started is judged (see `RowChange`). Other tables pass
 * straight through. The overlaid table is the caller's to name (`overlayTable`).
 *
 * `base` writes the table the SQL overlay reads; `createBaseTableSink` is a `base` that applies the
 * coordinator's revision, delete and reset rules to that table. It is a `ChunkedSyncSink`: it splits a
 * large batch, and each chunk is applied here as a batch of its own. The rows of a chunk and the
 * deletion of the intents it collects are one transaction, and the coordinator adopts the chunk once
 * that is stored. A write emitted meanwhile is stored between two chunks. When a chunk fails,
 * `applyChanges` rejects with the table, `intents` and the coordinator as the chunk before left them, and
 * the same batch delivered again does the rest. So it does when a revocation of a workspace or a
 * project comes between two chunks: the chunks left may hold what was revoked. With a base sink that is
 * a `TransactionalSyncSink` only, the batch is one chunk.
 *
 * A `base` without `applyChangesWith` writes on its own, so the batch takes three steps. The confirmed
 * creates of the entities it leaves deleted, or that a snapshot it completes did not deliver, are
 * collected first, so a crash after `base` has written the batch cannot leave such a create showing a
 * row the server does not have. Then `base` writes. Then the other intents the batch collects are
 * deleted, and the coordinator adopts it. If any of them fails, `applyChanges` rejects, the
 * coordinator has not adopted the batch, and delivering it again does what is left. Until then the
 * table can be ahead of the coordinator, whose confirmed writes keep showing in `project`.
 *
 * Delivering a batch again is safe with `createBaseTableSink`: it rewrites a row it holds at the same
 * revision with the same values and keeps a newer one.
 *
 * Every upsert and delete in the batch is collected and `applySyncBatch` is called once, so the
 * whole batch reconciles against a single copy of the base map. Applying row by row would copy the
 * full base map per row: O(current base size) per row, O(n²) to ingest a table of n rows.
 */
export function createSyncBackSink<V extends object>(
  base: ChunkedSyncSink,
  coordinator: Pick<WritePathCoordinator<V>, 'applySyncBatch'>,
  options: SyncBackSinkOptions
): ChunkedSyncSink;
export function createSyncBackSink<V extends object>(
  base: SyncSink,
  coordinator: Pick<WritePathCoordinator<V>, 'applySyncBatch'>,
  options: SyncBackSinkOptions
): SyncSink;
export function createSyncBackSink<V extends object>(
  base: SyncSink,
  coordinator: Pick<WritePathCoordinator<V>, 'applySyncBatch'>,
  options: SyncBackSinkOptions
): SyncSink {
  const entityTable = options.overlayTable;
  const idColumn = options.idColumn ?? 'id';
  const revisionColumn = options.revisionColumn ?? 'revision';
  const own = findInternals(coordinator);
  let snapshot: SnapshotTracking | undefined;

  // `base.applyChanges`, with `also` in its transaction when the caller has one to run there.
  function writeRows(changes: ReadonlyArray<RowChange>, also?: AlsoWrite): Promise<void> {
    return also !== undefined && isTransactional(base)
      ? base.applyChangesWith(entityTable, changes, also)
      : base.applyChanges(entityTable, changes);
  }

  /** The creates a snapshot in `changes` may collect: those confirmed when its `reset` arrives. */
  function eligibleIn(changes: ReadonlyArray<RowChange>): SnapshotTracking['eligible'] {
    return changes.some((change) => change.op === 'reset')
      ? (own?.confirmedCreates(entityTable) ?? new Map())
      : new Map();
  }

  // Applies a batch of the overlaid table, or a chunk of one. `store` writes the rows. `also` is what a
  // sink around this one adds to the transaction, so only when `base` has one.
  async function adopt(
    changes: ReadonlyArray<RowChange>,
    eligible: SnapshotTracking['eligible'],
    store: (also?: AlsoWrite) => Promise<void>,
    also?: AlsoWrite,
    since?: number
  ): Promise<void> {
    // Read the batch in order: the snapshot it continues or starts, the entities it leaves
    // deleted, and those a snapshot it completes did not deliver. A `reset` empties the table,
    // so what came before it in the batch no longer counts. Ids are compared by `idKey`: the page
    // may have written a UUID in another spelling than the feed prints.
    let tracking = snapshot;
    const deleted = new Map<string, EntityId>();
    const omitted = new Map<string, EntityId>();
    for (const change of changes) {
      switch (change.op) {
        case 'reset':
          tracking = { eligible, missing: new Set(eligible.keys()) };
          deleted.clear();
          omitted.clear();
          break;
        case 'snapshot-end':
          if (tracking !== undefined) {
            const { missing } = tracking;
            for (const [key, id] of tracking.eligible) if (missing.has(key)) omitted.set(key, id);
          }
          tracking = undefined;
          break;
        case 'upsert': {
          const id = syncedId(change.row, idColumn);
          if (id === undefined) break;
          const key = idKey(id);
          tracking?.missing.delete(key);
          deleted.delete(key);
          omitted.delete(key);
          break;
        }
        case 'delete': {
          const id = syncedId(change.key, idColumn);
          if (id === undefined) break;
          const key = idKey(id);
          if (tracking?.eligible.has(key)) tracking.missing.add(key);
          deleted.set(key, id);
          break;
        }
      }
    }
    // A `reset` empties the store table, so rows before the last one are gone and the
    // coordinator base drops them too; only what follows it is adopted.
    const lastReset = changes.findLastIndex((change) => change.op === 'reset');
    let unusable = 0;
    const entries = changes.flatMap((change, index): ReadonlyArray<SyncBaseEntry<V>> => {
      if (index < lastReset || change.op === 'reset' || change.op === 'snapshot-end') return [];
      if (change.op === 'delete') {
        const entityId = syncedId(change.key, idColumn);
        return entityId === undefined ? [] : [{ entityId, entityTable, deleted: true }];
      }
      const synced = syncableRow(change, idColumn, revisionColumn);
      if (synced === undefined) {
        unusable += 1;
        return [];
      }
      return [
        {
          entityId: synced.id,
          entityTable,
          value: synced.row as unknown as V,
          revision: synced.revision,
        },
      ];
    });
    // An entity a completed snapshot omitted is gone from the server's feed, as if deleted.
    for (const entityId of omitted.values()) {
      entries.push({ entityId, entityTable, deleted: true });
    }
    if (unusable > 0) {
      console.warn(
        `[sync-back] ${unusable} upsert(s) for "${entityTable}" lack a string or integer "${idColumn}" or a numeric "${revisionColumn}" and were not handed to the overlay; set idColumn/revisionColumn to match the table`
      );
    }
    const batch: SyncedBatch<V> = lastReset >= 0 ? { entries, reset: entityTable } : { entries };
    if (own !== undefined && isTransactional(base)) {
      await own.applySynced(
        batch,
        (removeIntents) =>
          store(async (tx) => {
            await removeIntents(tx);
            await also?.(tx);
          }),
        since
      );
      snapshot = tracking;
      return;
    }
    const gone = new Set([...deleted.values(), ...omitted.values()]);
    if (gone.size > 0) await own?.collectCreates(entityTable, gone);
    // The rows first, then the other intents: a query between the two writes sees base or overlay
    // and never neither, which would flicker the row to empty (I1/I5). The entities whose creates
    // were collected above have no row once this write lands.
    await store(also);
    snapshot = tracking;
    await (own === undefined ? coordinator.applySyncBatch(entries) : own.applySynced(batch));
  }

  const applyOverlaid = (changes: ReadonlyArray<RowChange>, also?: AlsoWrite): Promise<void> =>
    adopt(changes, eligibleIn(changes), (more) => writeRows(changes, more), also);

  const sink: SyncSink = {
    applyChanges: (table, changes) =>
      table === entityTable ? applyOverlaid(changes) : base.applyChanges(table, changes),
  };
  if (!isTransactional(base)) return sink;
  const transactional: TransactionalSyncSink = {
    ...sink,
    applyChangesWith: (table, changes, also) =>
      table === entityTable
        ? applyOverlaid(changes, also)
        : base.applyChangesWith(table, changes, also),
  };
  if (!isChunked(base)) return transactional;
  return chunkedSink(transactional, (table, changes, run, betweenChunks) => {
    if (table !== entityTable) return base.applyInChunks(table, changes, run, betweenChunks);
    // Read now: a create confirmed while the first chunks are stored is not one the feed left out.
    const eligible = eligibleIn(changes);
    const since = own?.revocations();
    return base.applyInChunks(
      table,
      changes,
      ({ adopts, store }) =>
        run({
          adopts,
          store(also) {
            if (adopts !== undefined) return adopt(adopts, eligible, store, also, since);
            return own === undefined || since === undefined ? store() : own.storeRows(store, since);
          },
        }),
      betweenChunks
    );
  });
}

function chunkedSink(
  { applyChangesWith }: Pick<TransactionalSyncSink, 'applyChangesWith'>,
  applyInChunks: ChunkedSyncSink['applyInChunks']
): ChunkedSyncSink {
  return {
    applyChanges: (table, changes, betweenChunks) =>
      applyInChunks(table, changes, (chunk) => chunk.store(), betweenChunks),
    applyChangesWith,
    applyInChunks,
  };
}

/** `base`, with the chunks of the tables that take no writes stored in turn with the durable steps. */
function inTurn(
  base: ChunkedSyncSink,
  own: NonNullable<ReturnType<typeof findInternals>>,
  overlaid: ReadonlySet<string>
): ChunkedSyncSink {
  return chunkedSink(base, (table, changes, run, betweenChunks) => {
    if (overlaid.has(table)) return base.applyInChunks(table, changes, run, betweenChunks);
    const since = own.revocations();
    return base.applyInChunks(
      table,
      changes,
      ({ adopts, store }) =>
        run({
          adopts,
          store: (also) =>
            own.storeRows(() => store(also), since, adopts === undefined ? undefined : table),
        }),
      betweenChunks
    );
  });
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
 * instance (an app's tasks and comments can: one coordinator owns one intent log for every
 * optimistic entity, per `createDispatchingSubmitPort`'s doc comment above), but the list shape
 * stays per-entity so an entity with a distinct coordinator needs no new API.
 *
 * The fold preserves every invariant of the single-entity sink: the underlying `base` sink always
 * sits at the bottom of the resulting closure chain, so the authoritative row is written to PGlite
 * exactly once per `applyChanges` call, and with a `TransactionalSyncSink` in one transaction with the
 * intents it collects (no neither-overlay-nor-base flicker). Each entry only reacts to its own
 * `overlayTable`, so entries never race or interfere with each other and list order is semantically
 * irrelevant. Name a table once per coordinator.
 *
 * Over a {@link ChunkedSyncSink}, a batch for a table that no entry names is stored in turn with the
 * durable steps of the first entry's coordinator, so a revocation ends such a batch too.
 */
export function createSyncBackSinks<V extends object>(
  base: ChunkedSyncSink,
  entries: ReadonlyArray<SyncBackSinkEntry<V>>
): ChunkedSyncSink;
export function createSyncBackSinks<V extends object>(
  base: SyncSink,
  entries: ReadonlyArray<SyncBackSinkEntry<V>>
): SyncSink;
export function createSyncBackSinks<V extends object>(
  base: SyncSink,
  entries: ReadonlyArray<SyncBackSinkEntry<V>>
): SyncSink {
  const own = entries[0] && findInternals(entries[0].coordinator);
  const overlaid = new Set(entries.map((entry) => entry.overlayTable));
  return entries.reduce<SyncSink>(
    (sink, entry) =>
      createSyncBackSink(sink, entry.coordinator, {
        overlayTable: entry.overlayTable,
        ...(entry.idColumn !== undefined && { idColumn: entry.idColumn }),
        ...(entry.revisionColumn !== undefined && { revisionColumn: entry.revisionColumn }),
      }),
    own !== undefined && isChunked(base) ? inTurn(base, own, overlaid) : base
  );
}

/**
 * What a boot found in the store, given to {@link BootBaseOptions.onBootReport}. The rows counted
 * in `quarantinedAtLoad` were moved to the intent quarantine and are not in the coordinator's log:
 * `readQuarantinedIntents` reads them, so the application can show "N changes could not be
 * restored" and let the user export or dismiss them.
 */
export interface BootReport {
  /**
   * Intent rows that failed the row contract when the log was rehydrated, after any schema boot
   * (for example a `status` this version does not know), moved to the quarantine.
   */
  readonly quarantinedAtLoad: number;
  /**
   * The revocations an earlier session was stopped in, or failed at, and this boot finished. Empty for
   * one that `upgradeSchema` or `discardStaleSchema` finished before the boot.
   */
  readonly revoked: ReadonlyArray<FinishedRevocation>;
  /**
   * With `schema`: the stale-schema check, which says whether the local tables were discarded and
   * why (`reason`). Null without `schema`.
   */
  readonly schema: StaleSchemaCheck | null;
}

/**
 * What a boot reads the tables that take writes from: the `schema` it loads, or the `entities` of
 * the one the caller has loaded.
 */
export type BootSchemaOptions<Table extends string> =
  | {
      entities?: never;
      /**
       * Boot the schema too. The engine's schema is not loaded yet, and boot runs in order: one
       * transaction holding the rest of any interrupted revocation, `discardStaleSchema` (a stamped
       * version lower than this schema's, or
       * the same version with a different DDL hash, drops the application's tables and keeps the
       * intent log), the library's own tables, the schema load and the new version stamp; then the
       * rehydrate, then a `flush` of the queued writes that is not awaited (a failure goes to
       * `onFlushError` and leaves them queued for the next flush, as for the coordinator's own
       * retry replay). A boot interrupted, or failing, inside the transaction leaves the previous
       * schema, the intent log, the quarantine and the stamps for the next boot. A store
       * stamped with a higher version than this schema's was written by a newer version of the
       * application: the boot throws `SchemaDowngradeError` and nothing is dropped, loaded or sent.
       * A schema that declares a table of the library throws `ClientSchemaError`.
       */
      schema: ClientSchema<Table>;
    }
  | {
      /**
       * The `entities` of the schema the caller has loaded (`upgradeSchema`, `loadSchema`), for a
       * boot that only rehydrates the log.
       */
      entities: EntityTables<Table>;
      schema?: never;
    };

export type BootCoordinatorOptions<
  V extends object,
  Table extends string = never,
> = BootSchemaOptions<Table> & BootBaseOptions<V>;

export interface BootBaseOptions<V extends object> {
  /** Seed authoritative base rows the rehydrated overlay sits over: by table, then by entity id. */
  base?: SeedRows<V>;
  engine: PgliteEngine;
  /**
   * The store's offline limit. The boot opens it before it sends a write, and the coordinator sends none
   * while the store is locked. Absent: no limit, and nothing about it is stored.
   */
  offlineLimit?: OfflineLimit;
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
   * The revision column of each table that takes writes where it is not `'revision'`: the names in
   * `SyncBackSinkOptions.revisionColumn`. After a reload the coordinator reads from it whether a synced
   * row already carries a confirmed write, whose intent it then collects.
   */
  revisionColumns?: Readonly<Record<string, string>>;
  /**
   * Schedules the coordinator's delayed load-shed re-flush; passed on as
   * {@link CoordinatorOptions.scheduleRetry}. Absent: `setTimeout`.
   */
  scheduleRetry?: (fn: () => void, delayMs: number) => void;
  submit: IntentSubmitPort<V>;
  /**
   * Passed on as {@link CoordinatorOptions.submitTimeoutMs}. Absent: `DEFAULT_SUBMIT_TIMEOUT_MS`.
   */
  submitTimeoutMs?: number;
  /**
   * Take over a store that belongs to another user: the application's explicit choice after a boot
   * failed with `StoreOwnerError`. In the schema transaction, every table of `schema` and of the
   * store's earlier schema versions, the intent quarantine and the stamps are dropped, that
   * user's unsent writes with them, before `userId` adopts the empty store; nothing of theirs is
   * loaded or sent. A store of `userId`, or one without an owner, boots as without it, so one that
   * holds another workspace of theirs is still refused with `StoreWorkspaceError`. Needs `schema`. It is refused with `StoreOwnerError` too, and deletes nothing, when the store predates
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
  /**
   * The workspace this store was booted for. Scopes the rehydrate, stamps every insert, and is what an
   * eviction matches. See {@link CoordinatorOptions.workspaceId}. A boot stamps it in
   * `statebloom_meta` beside the user, in the same transaction, when the store has none yet. A boot
   * of the store's user whose workspace differs from the stamp throws `StoreWorkspaceError` before any
   * intent is loaded or flushed, and deletes nothing.
   */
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
 * `base`, or the entity's stored row, has already caught up with is collected too. With `schema`, it also discards a stale local
 * schema and flushes at the end of the boot. Before any of that it checks the store's owner and
 * workspace (see {@link BootBaseOptions.userId}), then finishes every revocation the store has a record of, so no row
 * or write of a revoked workspace or project is read or sent. If that fails the boot rejects. What the
 * boot finished, discarded and quarantined goes to {@link BootBaseOptions.onBootReport}.
 *
 * `Table` is the tables the coordinator's `emit` takes: the names in `entities`, unless given.
 */
export async function bootCoordinator<V extends object, Table extends string = never>(
  options: BootCoordinatorOptions<V, Table>
): Promise<WritePathCoordinator<V, Table>> {
  const {
    engine,
    submit,
    base,
    offlineLimit,
    onBootReport,
    onFlushError,
    onSubmitError,
    retryAttemptCap,
    revisionColumns,
    scheduleRetry,
    schema,
    submitTimeoutMs,
    takeOver,
    trace,
    userId,
    workspaceId,
  } = options;
  const entities = schema === undefined ? options.entities : schema.entities;
  const persistence = createPgliteIntentPersistence<V>(
    engine,
    workspaceId,
    entities,
    revisionColumns
  );
  let check: StaleSchemaCheck | null = null;
  let finished: FinishedRevocations;
  if (schema)
    ({ check, finished } = await bootSchema(
      engine,
      schema,
      userId,
      workspaceId,
      takeOver === true
    ));
  else if (takeOver) throw new Error('[store] takeOver needs the schema whose tables it drops');
  else {
    finished = await engine.transaction(async (tx) => {
      await claimStoreOwner(tx, userId, workspaceId);
      const found = await finishRevocations(tx);
      await ensureIntentsTable(tx);
      await tx.exec(DROP_STAGED_ROWS);
      return found;
    });
  }
  await offlineLimit?.open(engine);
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
  onBootReport?.({ schema: check, quarantinedAtLoad: quarantined, revoked: finished.revoked });
  const coordinator = createWritePathCoordinator<V, Table>({
    entities,
    persistence,
    submit,
    initial: log,
    workspaceId,
    ...(offlineLimit ? { isLocked: offlineLimit.isLocked } : {}),
    ...(onFlushError ? { onFlushError } : {}),
    ...(onSubmitError ? { onSubmitError } : {}),
    ...(retryAttemptCap === undefined ? {} : { retryAttemptCap }),
    ...(scheduleRetry ? { scheduleRetry } : {}),
    ...(submitTimeoutMs === undefined ? {} : { submitTimeoutMs }),
    ...(trace ? { trace } : {}),
  });
  // A write sent before the revocation is sent again, and its answer may hold a row of the project.
  for (const names of finished.namesProject) internalsOf(coordinator).judgeAnswers(names);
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
}

/**
 * Delete a store's data, for sign-out: what a store core runs for a `wipe` request. One transaction
 * drops every table of `schema` and of the store's earlier schema versions, `intents` among them, the
 * intent quarantine and the owner and workspace stamps, so the store belongs to whoever boots it next
 * (`wipeSchema` has the one case where the stamps stay). It runs behind every durable write already under way, and no write is
 * sent or stored while it does. The coordinator then drops its log, and a flush parked on a submit
 * abandons its batch when the submit settles. A write already on the wire may still reach the server;
 * its result is dropped. If the transaction fails nothing is deleted, in the store or in memory.
 *
 * The engine stays open, and the dropped rows' bytes stay in its data directory. A store core closes
 * the engine next, and `StoreHandle.wipe` then removes the directory. A host that calls this without
 * `createStore` closes the engine and calls `removeDataDir` itself.
 */
export async function wipeStore<V extends object>(options: WipeStoreOptions<V>): Promise<void> {
  const { coordinator, engine, schema } = options;
  await internalsOf(coordinator).discard(() => wipeSchema(engine, schema));
}
