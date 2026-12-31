// Production write-path bindings. The write-path coordinator drives the pure intent machine through
// injected ports; this module is the thin layer that satisfies those ports against the real
// infrastructure:
//
//  - createHttpIntentSubmitPort: an IntentSubmitPort over an HTTP mutation API on the
//    application's server. It sends the intent's change + expected_revision (+ intent_id for
//    idempotency) and maps the HTTP outcome to a ServerResult: 200 is ack(new revision), a 409
//    revision mismatch is conflict(authoritative snapshot), an answer that leaves open whether the write
//    was applied is retry, 401 is undelivered (thrown), and any other refusal is reject.
//  - createSyncBackSink: a SyncSink wrapper that hands every authoritative batch of the overlaid
//    table to the coordinator as well (sync handoff: reconcile base + GC confirmed intents), in the
//    transaction in which the underlying store sink writes the batch when it has one.
//  - createSyncBackSinks: the list form of createSyncBackSink; folds N per-entity entries (each
//    with its own coordinator + baseTable) over a single base sink, so a consumer with multiple
//    optimistic entities does not hand-nest createSyncBackSink calls one level per entity.
//  - bootCoordinator: load the schema and build the coordinator over its engine.
//
// The HTTP transport is an injected `send` so this stays testable headless and the app supplies the
// real fetch adapter (auth headers, base URL); HTTP never leaks into the store core.

import type { EntityId, WorkspaceId } from '@statebloom/core';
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
import { arrivalOf } from '../sync/batch-arrival.js';
import { createLog, type SeedRows, type ServerResult, type SyncBaseEntry } from './machine.js';
import {
  buildCoordinator,
  DEFAULT_RETRY_AFTER_MS,
  findInternals,
  type CoordinatorOptions,
  type IntentSubmitPort,
  type SyncedBatch,
  type WritePathCoordinator,
} from './coordinator.js';
import { ClientSchemaError } from '../client-schema-error.js';
import { entityIdColumn, loadSchema, type ClientSchema } from '../schema-loader.js';
import { idKey, integerId } from '../id-key.js';
import { createPgliteIntentPersistence } from './store.js';
import { INTENTS_TABLE } from './table.js';

/** A transport-agnostic HTTP response the submit port maps to a ServerResult. */
export interface MutationResponse {
  body: unknown;
  /**
   * The response's `Retry-After` header, pre-parsed to milliseconds by the transport adapter
   * and kept out of `toServerResult`'s pure table so it stays Headers-API-agnostic.
   * `undefined` when the header was absent; the write is then sent again after the default delay of 2 s,
   * as it is for a delay below 1, above 2^31 - 1 or `NaN`.
   */
  retryAfterMs?: number;
  status: number;
}

/**
 * Whether `status` leaves open if the server applied the write, or says that it has not looked at it yet:
 * a timeout, a rate limit, and every 5xx, since a server can fail after it has committed. The write is
 * replayed under its `intent_id`, never listed as refused: writing it again after a refusal makes a new
 * intent, which the server cannot recognise as the same write.
 */
function isUndecided(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/** The answer that has the coordinator send the write again under its id. */
function retryOf(response: MutationResponse): ServerResult<never> {
  return {
    kind: 'retry',
    retryAfterMs: response.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS,
    ...(response.status === 429 && { rateLimited: true }),
  };
}

/** The injected HTTP call: issue a mutation request and resolve its (already-parsed) response. */
export type MutationSender = (request: {
  body: Record<string, unknown>;
  method: 'DELETE' | 'PATCH' | 'POST';
  path: string;
  /** Aborted when the coordinator gives the request up: pass it to `fetch`. */
  signal?: AbortSignal;
}) => Promise<MutationResponse>;

export interface HttpIntentSubmitPortOptions {
  /** Entity-specific mutation API shape: the concrete adapter the consumer supplies. */
  mutation: EntityMutationAdapter;
  send: MutationSender;
  workspaceId: WorkspaceId;
}

/**
 * The entity-specific shape of the mutation API the submit port speaks to: how to build the
 * request paths from the workspace + intent, and how to read the new revision / a revision-conflict
 * snapshot out of the response body. Lifting these out keeps the port's logic (idempotency, the causal base (invariant I3), and never
 * silently applying a conflict (invariant I4)) entity-agnostic. The concrete adapter is supplied by
 * the consuming app (e.g. one adapter for tasks and one for comments).
 */
export interface EntityMutationAdapter {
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
  readConflict(body: unknown): { serverRevision: number; serverValue: unknown } | undefined;
  /**
   * Read the new server revision from a 2xx body when `readAck` is absent or returns `undefined`;
   * the ack does not rebase (`rebaseSiblings: false`). `undefined` means the machine cannot
   * advance, so the write is sent again under its `intent_id`.
   */
  readRevision(body: unknown): number | undefined;
  /** Build the path of an existing entity, to which an update is sent as a PATCH and a delete as a DELETE. */
  updatePath(workspaceId: WorkspaceId, entityId: EntityId): string;
}

/**
 * The HTTP-status to ServerResult decision table, shared by the create (POST), update (PATCH) and delete
 * (DELETE) branches of `createHttpIntentSubmitPort.submit`, which acks a delete answered 204 itself. Only
 * "the server evaluated this write and applied nothing" rejects; an answer that does not say so keeps the
 * optimistic write.
 *
 * | Status                                | Result                                              |
 * | ------------------------------------- | --------------------------------------------------- |
 * | 2xx with a readable revision          | `ack` (`readAck` first, then `readRevision`)        |
 * | 2xx without a readable revision       | `retry` (the write may be applied, at no known      |
 * |                                       | revision)                                           |
 * | 409 with a readable conflict snapshot | `conflict` when `opts.allowConflict`, else `reject` |
 * | 429                                   | `retry` with `rateLimited`                          |
 * | 408 and every 5xx                     | `retry`                                             |
 * | 401                                   | never reaches this table: `submit` throws it        |
 * | any other                             | `reject`                                            |
 *
 * A conflict snapshot whose `serverValue` is not an object is not readable.
 *
 * An `ack` read by `readRevision` carries `rebaseSiblings: false`: only `readAck` can prove the
 * revision is the one this write produced.
 *
 * A `retry` carries the response's parsed `Retry-After` as `retryAfterMs`, else
 * `DEFAULT_RETRY_AFTER_MS`. The retry arms run before the conflict/reject arms: the server has not
 * said that it refuses the write, so it must never fall through to `reject` and revert a live
 * optimistic write. A 401 (expired session) is undelivered rather than retried: `submit` throws, so the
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
        kind: 'ack',
        serverRevision: ack.serverRevision,
        rebaseSiblings: ack.rebaseSiblings,
      };
    }
    const serverRevision = mutation.readRevision(response.body);
    return serverRevision === undefined
      ? retryOf(response)
      : { kind: 'ack', serverRevision, rebaseSiblings: false };
  }

  if (isUndecided(response.status)) return retryOf(response);

  const conflict =
    opts.allowConflict && response.status === 409
      ? mutation.readConflict(response.body)
      : undefined;
  if (conflict !== undefined) {
    // A snapshot that is not a row cannot be shown or resolved: an unrecognised conflict.
    const { serverValue } = conflict;
    if (typeof serverValue !== 'object' || serverValue === null || Array.isArray(serverValue)) {
      return { kind: 'reject' };
    }
    return {
      kind: 'conflict',
      serverRevision: conflict.serverRevision,
      serverValue: serverValue as V,
    };
  }

  return { kind: 'reject' };
}

/**
 * An IntentSubmitPort over an HTTP mutation API. The intent's `change` is the PATCH body, and a DELETE has
 * none of it; `expected_revision` carries the causal base (invariant I3) and `intent_id` makes the request
 * idempotent against retries. The server's verdict becomes a ServerResult the machine applies: ack
 * advances to the returned revision, a revision mismatch surfaces the authoritative snapshot as a
 * conflict (never silently applied, invariant I4), an answer that leaves open whether the write was
 * applied retries (see `toServerResult`), and any other refusal rejects. An `options.mutation` callback
 * that throws is logged with `console.error`. The write is then refused, except when `readAck` or
 * `readRevision` throws or reads no revision in a 2xx response: the server may have applied that write, so
 * it is sent again under its `intent_id`. A delete answered 204 is accepted without a revision: the row is
 * gone, so there is none to read. A rejection from `send` propagates, as a transport failure the
 * coordinator requeues; so does a 401: the server never evaluated the write, so it stays queued instead of
 * being reverted. The entity-specific routing/envelope lives in `options.mutation`; the mapping from HTTP
 * outcome to ServerResult is `toServerResult` above.
 */
export function createHttpIntentSubmitPort<V extends object>(
  options: HttpIntentSubmitPortOptions
): IntentSubmitPort<V> {
  const { send, workspaceId, mutation } = options;
  return {
    async submit(it: Intent<Partial<V>>, signal?: AbortSignal): Promise<ServerResult<V>> {
      // A create intent POSTs the full entity: `entityId` is the client-assigned id so the
      // synced row reconciles to the same intent; `intent_id` keeps the replay idempotent.
      // Everything else is a PATCH or a DELETE of an existing entity.
      const create = it.op === 'create';
      const change = it.change as Record<string, unknown>;
      // Only `send` is transport. A path builder that throws, on a missing field for example, does so
      // before anything is sent and in the same way on every attempt. It rejects the intent, recorded,
      // instead of reaching the coordinator's requeue path.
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
            method: it.op === 'delete' ? 'DELETE' : 'PATCH',
            path: mutation.updatePath(workspaceId, it.entityId),
            body: { ...change, expected_revision: it.expectedRevision, intent_id: it.id },
          };
        }
      } catch (error) {
        reportAdapter(
          create ? 'createPath' : 'updatePath',
          it.auditLabel,
          'listed as refused',
          error
        );
        return { kind: 'reject' };
      }
      if (request === undefined) return { kind: 'reject' };
      const response = await send(signal === undefined ? request : { ...request, signal });
      // An expired session is not a refusal of this write. Thrown outside the try below so
      // it reaches the coordinator's requeue path instead of becoming a reject.
      if (response.status === 401) {
        throw new Error('mutation not delivered: 401 Unauthorized (session expired)');
      }
      if (it.op === 'delete' && response.status === 204) {
        return { kind: 'ack', serverRevision: it.expectedRevision + 1, rebaseSiblings: false };
      }
      const accepted = response.status >= 200 && response.status < 300;
      try {
        // Creates never carry expected_revision, so a 409 conflict cannot occur there.
        const result = toServerResult<V>(response, mutation, { allowConflict: !create });
        if (!accepted || result.kind !== 'retry') return result;
        throw new Error(`no revision in a response of status ${response.status}`);
      } catch (error) {
        if (!accepted) {
          reportAdapter('readConflict', it.auditLabel, 'listed as refused', error);
          return { kind: 'reject' };
        }
        // The server may have applied it, so it is not refused: a refused write that the user makes again
        // has a new id, and the server would apply it twice.
        reportAdapter('readAck or readRevision', it.auditLabel, 'sent again', error);
        return retryOf(response);
      }
    },
  };
}

/**
 * Logs a failure of one of the application's `callbacks` and what becomes of the write, since nothing else
 * would say why. Without the write's change and the response's body.
 */
function reportAdapter(
  callbacks: string,
  auditLabel: string,
  outcome: 'listed as refused' | 'sent again',
  error: unknown
): void {
  console.error(
    '[submit] %s of the mutation adapter failed, so a %s write is %s:',
    callbacks,
    auditLabel,
    outcome,
    error
  );
}

/**
 * Route each intent to a submit port by the table it writes to (`entityTable`). A single coordinator
 * owns one intent log for every optimistic entity, so the only entity-specific seam at submit time is
 * which API the intent speaks to: `byTable[table]` when present, else `fallback`. The port does not know
 * the tables of the schema, so it cannot tell a misspelt name in `byTable` from a table left to `fallback`,
 * and the writes to the table that was meant go to `fallback`.
 */
export function createDispatchingIntentSubmitPort<V extends object>(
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
  /**
   * The store table whose authoritative upserts drive the overlay handoff. A completed snapshot
   * (`snapshot-end`) collects only confirmed creates and deletes whose `entityTable` it is.
   */
  baseTable: string;
  /** The overlaid table's entity key column; match `EntityOverlayDefinition.idColumn`. Default `'id'`. */
  idColumn?: string;
  /** The overlaid table's monotonic version column; match `EntityOverlayDefinition.revisionColumn`. Default `'revision'`. */
  revisionColumn?: string;
}

/**
 * The entity id of a synced row, as an intent holds it: `statebloom_intents` keeps ids as text, so the integer a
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
   * The table's entities whose create or delete was confirmed when the `reset` arrived, by `idKey`: those
   * whose writes the completed snapshot may collect.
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
 * ever synced, and an entity the batch leaves deleted loses its confirmed intents, once none of its writes
 * is unanswered (an acked delete, and a confirmed create whose row the feed never delivers would otherwise
 * overlay a row the server does not have); an upsert earlier in the batch than the entity's delete is not adopted, one after it
 * is. A `reset` drops every base row of the table and collects no intent: the snapshot after it may
 * continue in later batches, so an entity missing from this one may still arrive. The sink records
 * which of the entities with a create or a delete confirmed before the `reset` arrived the snapshot
 * delivers, and its `snapshot-end` collects the confirmed intents of every one it did not deliver, as a
 * delete would. After a second `reset` only the snapshot it started is judged (see
 * `RowChange`). Other tables pass straight through. The overlaid table is the caller's to name (`baseTable`).
 *
 * `base` writes the table the SQL overlay reads; `createBaseTableSink` is a `base` that applies the
 * coordinator's revision, delete and reset rules to that table. It is a `ChunkedSyncSink`: it splits a
 * large batch, and each chunk is applied here as a batch of its own. The rows of a chunk and the
 * deletion of the intents it collects are one transaction, and the coordinator adopts the chunk once
 * that is stored. A write emitted meanwhile is stored between two chunks. When a chunk fails,
 * `applyChanges` rejects with the table, `statebloom_intents` and the coordinator as the chunk before left them, and
 * the same batch delivered again does the rest. So it does when a revocation of a workspace or a
 * project comes between two chunks: the chunks left may hold what was revoked. With a base sink that is
 * a `TransactionalSyncSink` only, the batch is one chunk.
 *
 * A `base` without `applyChangesWith` writes on its own, so the batch takes two steps: `base` writes, then
 * the intents the batch collects are deleted and the coordinator adopts it. If either fails,
 * `applyChanges` rejects, the coordinator has not adopted the batch, and delivering it again does what is
 * left. Until then the table can be ahead of the coordinator, whose confirmed writes keep showing in
 * `project`.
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
  const entityTable = options.baseTable;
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

  /** The entities a snapshot in `changes` may collect: see {@link SnapshotTracking.eligible}. */
  function eligibleIn(changes: ReadonlyArray<RowChange>): SnapshotTracking['eligible'] {
    return changes.some((change) => change.op === 'reset')
      ? (own?.confirmedWithoutRow(entityTable, arrivalOf(changes)) ?? new Map())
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
    // Read the batch in order: the snapshot it continues or starts, and the entities a snapshot it
    // completes did not deliver. A `reset` empties the table,
    // so what came before it in the batch no longer counts. Ids are compared by `idKey`: the page
    // may have written a UUID in another spelling than the feed prints.
    let tracking = snapshot;
    const omitted = new Map<string, EntityId>();
    for (const change of changes) {
      switch (change.op) {
        case 'reset':
          tracking = { eligible, missing: new Set(eligible.keys()) };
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
          omitted.delete(key);
          break;
        }
        case 'delete': {
          const id = syncedId(change.key, idColumn);
          if (id === undefined) break;
          const key = idKey(id);
          if (tracking?.eligible.has(key)) tracking.missing.add(key);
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
    const batch: SyncedBatch<V> = {
      entries,
      table: entityTable,
      ...(lastReset >= 0 && { reset: entityTable }),
    };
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
    // The rows first, then the intents: a query between the two writes sees base or overlay
    // and never neither, which would flicker the row to empty (I1/I5).
    await store(also);
    await (own === undefined ? coordinator.applySyncBatch(entries) : own.applySynced(batch));
    snapshot = tracking;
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

/** `base`, with the chunks of the tables that take no writes stored in turn with the coordinator's steps. */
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
            own.storeRows(
              () => store(also),
              since,
              adopts && { isReset: adopts.some((it) => it.op === 'reset'), table }
            ),
        }),
      betweenChunks
    );
  });
}

/** One overlaid entity's slot in a `createSyncBackSinks` list: its own coordinator plus the
 * store table its authoritative upserts land in. Unlike the single-entity `SyncBackSinkOptions`,
 * `baseTable` is required here: a list of N entities has no sensible "default" table. */
export interface SyncBackSinkEntry<V extends object> {
  baseTable: string;
  coordinator: Pick<WritePathCoordinator<V>, 'applySyncBatch'>;
  /** Entity key column of this table; default `'id'`. */
  idColumn?: string;
  /** Version column of this table; default `'revision'`. */
  revisionColumn?: string;
}

/**
 * The list-form `createSyncBackSink` for N overlaid entities: fold the single-entity wrapper over
 * `base` once per entry instead of hand-nesting `createSyncBackSink(createSyncBackSink(...))` at the
 * call site. Each entry carries its own coordinator reference. Entries may share one coordinator
 * instance (an app's tasks and comments can: one coordinator owns one intent log for every
 * optimistic entity, per `createDispatchingIntentSubmitPort`'s doc comment above), but the list shape
 * stays per-entity so an entity with a distinct coordinator needs no new API.
 *
 * The fold preserves every invariant of the single-entity sink: the underlying `base` sink always
 * sits at the bottom of the resulting closure chain, so the authoritative row is written to PGlite
 * exactly once per `applyChanges` call, and with a `TransactionalSyncSink` in one transaction with the
 * intents it collects (no neither-overlay-nor-base flicker). Each entry only reacts to its own
 * `baseTable`, so entries never race or interfere with each other and list order is semantically
 * irrelevant. Name a table once per coordinator.
 *
 * Over a {@link ChunkedSyncSink}, a batch for a table that no entry names is stored in turn with the
 * steps of `coordinator`, the first entry's by default, so a revocation ends such a batch too. A store in
 * which no table takes writes has no entry: name its coordinator.
 */
export function createSyncBackSinks<V extends object>(
  base: ChunkedSyncSink,
  entries: ReadonlyArray<SyncBackSinkEntry<V>>,
  coordinator?: Pick<WritePathCoordinator<V>, 'applySyncBatch'>
): ChunkedSyncSink;
export function createSyncBackSinks<V extends object>(
  base: SyncSink,
  entries: ReadonlyArray<SyncBackSinkEntry<V>>,
  coordinator?: Pick<WritePathCoordinator<V>, 'applySyncBatch'>
): SyncSink;
export function createSyncBackSinks<V extends object>(
  base: SyncSink,
  entries: ReadonlyArray<SyncBackSinkEntry<V>>,
  coordinator = entries[0]?.coordinator
): SyncSink {
  const own = coordinator && findInternals(coordinator);
  const overlaid = new Set(entries.map((entry) => entry.baseTable));
  return entries.reduce<SyncSink>(
    (sink, entry) =>
      createSyncBackSink(sink, entry.coordinator, {
        baseTable: entry.baseTable,
        ...(entry.idColumn !== undefined && { idColumn: entry.idColumn }),
        ...(entry.revisionColumn !== undefined && { revisionColumn: entry.revisionColumn }),
      }),
    own !== undefined && isChunked(base) ? inTurn(base, own, overlaid) : base
  );
}

export interface BootCoordinatorOptions<
  V extends object,
  Table extends string = never,
> extends Omit<CoordinatorOptions<V, Table>, 'entities' | 'initial' | 'persistence'> {
  /** Authoritative base rows the overlay starts from: by table, then by entity id. */
  base?: SeedRows<V>;
  engine: PgliteEngine;
  /**
   * The schema to load. Its `entities` are the tables that take writes. One that declares a table of the
   * library throws `ClientSchemaError`.
   */
  schema: ClientSchema<Table>;
}

/** The entity tables whose id column is an integer, by `tables`, what the database has. */
export function integerIdTables(
  entities: ClientSchema['entities'],
  tables: Awaited<ReturnType<typeof loadSchema>>
): Set<string> {
  return new Set(
    Object.keys(entities).filter((table) => {
      const idColumn = entityIdColumn(entities, table);
      return idColumn !== undefined && tables.get(table)?.integers.includes(idColumn) === true;
    })
  );
}

/**
 * Load `schema` into `engine` and build the write-path coordinator over it, with an empty log. Throws
 * `ClientSchemaError` when `engine` holds writes already, in `statebloom_intents`: the overlay would show them, and
 * the coordinator would never send them. They are neither loaded nor deleted.
 *
 * An id of a table whose id column is an integer is the number it spells, for `emit` and for `project`: the
 * column prints a row written to `08` as `8`.
 *
 * `Table` is the tables the coordinator's `emit` takes: the names in the schema's `entities`, unless given.
 */
export async function bootCoordinator<V extends object, Table extends string = never>(
  options: BootCoordinatorOptions<V, Table>
): Promise<WritePathCoordinator<V, Table>> {
  const { base, engine, schema, ...rest } = options;
  const loaded = await loadSchema(engine, schema);
  const { rows } = await engine.query(`SELECT id FROM ${INTENTS_TABLE} LIMIT 1`);
  if (rows.length > 0) {
    throw new ClientSchemaError(
      `[store] the database was opened with writes in ${INTENTS_TABLE}, which no store can settle: open ` +
        'a dump in which that table is empty, or an empty database'
    );
  }
  const { entities } = schema;
  const numbered = integerIdTables(entities, loaded);
  return buildCoordinator<V, Table>(
    {
      ...rest,
      entities,
      initial: createLog<V>(base),
      persistence: createPgliteIntentPersistence<V>(engine, options.workspaceId, entities),
    },
    (table, id) => (numbered.has(table) ? (integerId(id) as EntityId) : id)
  );
}
