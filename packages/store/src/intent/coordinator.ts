// The write-path coordinator: the imperative shell that drives the pure intent machine through the
// full loop. A command emits an intent; it is persisted and queued; it is flushed to the
// application's server; the server result is applied; sync brings the authoritative row back; the
// confirmed intent is GC'd on handoff. Every effect (server, PGlite, sync) is an injected port, so
// the loop is testable headless and the production bindings (HTTP route, SyncSink) are thin
// adapters that satisfy these interfaces.
//
// The command registry that authors intents is a separate concern; here a command is anything that
// produces a NewIntent. Every creation site must carry a semantic auditLabel (e.g.
// `task.status.update`), enforced at `emit`.

import type { EntityId, IntentId, WorkspaceId } from '@statebloom/core';
import type { Intent, IntentOp, Unsubscribe } from '@statebloom/boundaries';
import { recordGauge, traced } from '@statebloom/observe';
import type { PgliteTransaction } from '../engine.js';
import type { RevokedWrites } from '../revoke-delete.js';
import type { RevokedEntity } from '../revoke-conflicts.js';
import { entityKey, idKey, rowKey } from '../id-key.js';
import { spanClock, spanOptions, traceParent, type TraceOptions } from '../trace.js';
import {
  applyServerResult,
  awaitsAnswer,
  awaitsInFlight,
  awaitsInsert,
  claim,
  appendIntent,
  appendRefused,
  createLog,
  garbageOver,
  insertDependents,
  isUnackedInsert,
  project,
  rebasedIds,
  refuse,
  rejectOf,
  release,
  requeue,
  rollbackEmit,
  rowInstead,
  submit,
  supersede,
  supersededBy,
  syncOutcome,
  writeOutcome,
  type BaseRow,
  type IntentConflict,
  type IntentLog,
  type IntentReject,
  type NewIntent,
  type ProjectedEntity,
  type RefusedWrites,
  type ServerResult,
  type SyncBaseEntry,
  type SyncBaseRow,
} from './machine.js';
import { tell } from '../listeners.js';
import { checkCount, checkTimer, MAX_TIMER_MS } from '../number-checks.js';
import type { EntityTables } from '../schema-loader.js';
import { nextMoment } from '../sync/batch-arrival.js';
import { jsonChange } from './json-change.js';
import { createLogIndex } from './log-index.js';
import { createRetries, type FailedAttempt, type FailedRound } from './retries.js';
import { unknownTable, type IntentChange, type IntentPersistence } from './store.js';

/** The API boundary: persist a submitted intent and report the server's verdict. */
export interface IntentSubmitPort<V extends object> {
  /**
   * Sends one write. Answer `reject` only when the server has applied nothing. When it may have applied the
   * write, answer `retry` or throw: the write is then sent again under its id, while a refused write that
   * the user makes again has a new one. The coordinator aborts `signal` when no answer came within
   * {@link CoordinatorOptions.submitTimeoutMs}: pass it to `fetch`, so the request is cancelled.
   */
  submit(intent: Intent<Partial<V>>, signal?: AbortSignal): Promise<ServerResult<V>>;
}

/**
 * A calm-notice read model for an intent the coordinator is retrying after a failed attempt: a
 * `retry` verdict, or a submit that threw while the server decided other writes in the same flush.
 * The intent is not rejected: its optimistic overlay stays live and it stays queued. `attempt` counts
 * those attempts so far, also the ones that do not count towards the retry cap (see
 * {@link CoordinatorOptions.retryAttemptCap}). At the cap the intent leaves this list
 * for {@link WritePathCoordinator.listRejects}, as an `'unanswered'` {@link SurfacedReject}.
 */
export interface IntentRetrying<V> {
  readonly attempt: number;
  readonly auditLabel: string;
  readonly change: Partial<V>;
  readonly entityId: EntityId;
  readonly entityTable: string;
  readonly intentId: IntentId;
  readonly op: IntentOp;
}

/**
 * Why a write is on {@link WritePathCoordinator.listRejects}:
 * - `'refused'`: the server refused it, or it needs a row whose create was refused or dropped, and was not
 *   sent. Its intent is `rejected` and its overlay already reverted; `acknowledgeReject` clears the notice.
 *   An edit or a delete that was not sent is on {@link WritePathCoordinator.listConflicts} instead when the
 *   server has a row with its id.
 * - `'unanswered'`: the server never accepted or refused it, and the coordinator stopped sending it
 *   after the retry cap. Its intent is still `queued`, its overlay still shows, and later writes to
 *   its entity wait behind it, until the user chooses `retryUnanswered` or `discardUnanswered`.
 */
export type RejectReason = 'refused' | 'unanswered';

/** A write that did not go through, as {@link WritePathCoordinator.listRejects} lists it. */
export interface SurfacedReject<V> extends IntentReject<V> {
  readonly reason: RejectReason;
}

/**
 * Where the writes made on this device stand, as {@link WritePathCoordinator.syncState} returns it:
 * enough for a notice of the writes that did not go through, one of the conflicts, and a one-line sync
 * status.
 */
export interface SyncState<V> {
  /** {@link WritePathCoordinator.listConflicts}: the writes that need a choice between them and a row of the server. */
  readonly conflicts: ReadonlyArray<IntentConflict<V>>;
  /** The writes the server has not confirmed yet: `queued` or `pending` intents, unanswered ones included. */
  readonly pending: number;
  /** {@link WritePathCoordinator.listRejects}. */
  readonly rejects: ReadonlyArray<SurfacedReject<V>>;
  /** {@link WritePathCoordinator.listRetrying}. */
  readonly retrying: ReadonlyArray<IntentRetrying<V>>;
}

/**
 * How many failed attempts at one intent the coordinator makes, while the server decides other writes,
 * before it surfaces the intent as unanswered (see {@link CoordinatorOptions.retryAttemptCap}).
 */
export const DEFAULT_RETRY_ATTEMPT_CAP = 3;

/**
 * How long a failed attempt waits when the server named no delay: a retryable response without a parsed
 * `Retry-After`, or with one that no timer can wait out, and a submit that threw while the server decided
 * other writes.
 */
export const DEFAULT_RETRY_AFTER_MS = 2000;

/** How long the coordinator waits for the answer to one submit. */
export const DEFAULT_SUBMIT_TIMEOUT_MS = 30_000;

/** The write path over one intent log. `Table` is the tables `emit` takes; without it, none. */
export interface WritePathCoordinator<V extends object, Table extends string = never> {
  /**
   * Acknowledge a surfaced plain reject (`reason` `'refused'`) and GC its rejected intent.
   * Idempotent. A no-op for an `'unanswered'` write, which only `discardUnanswered` removes, so an
   * application that acknowledges every notice once shown never drops a write the server has not seen.
   * The notice stays listed until its row is deleted: if that fails this rejects, and can be called
   * again. `clearConflict` and `discardUnanswered` work the same way.
   */
  acknowledgeReject(intentId: IntentId): Promise<void>;
  /**
   * Sync-back: adopt the authoritative row and GC any confirmed intent (handoff), then collect the
   * log's other garbage as {@link collectGarbage} does. A row whose
   * `revision` is lower than the one already held for the entity is ignored, so delivery
   * need not be ordered per entity; a row at the same revision replaces the held one.
   */
  applySync(entityTable: string, entityId: EntityId, value: V, revision: number): Promise<void>;
  /**
   * Sync-back for a whole batch: the same handoff as {@link applySync}, applied once for every
   * entry, but reconciling the base map in one pass instead of one per entry (see
   * `syncBaseBatch`'s doc comment in machine.ts for why that matters at volume). Prefer this over
   * looping `applySync` when reconciling more than one authoritative row from the same sync batch.
   * An entry older than the row held for its entity, in base or earlier in the batch, is ignored.
   * A delete entry drops the entity's base row, and when the batch ends with the entity deleted and none of
   * its writes unanswered, its confirmed intents are collected. So are they when a row follows the delete, in
   * the batch or in a later one, whatever is unanswered: they were made on the row that is gone.
   * The intents {@link collectGarbage} collects go in
   * the same delete. The delete comes first: if it fails this rejects with the base and the
   * log as they were, and the same batch applied again collects them.
   *
   * An entity the batch leaves deleted while it still has writes the server has not answered
   * (`queued` or `pending`) is remembered, in memory only, until a row for it arrives or none of
   * those writes is left. Its confirmed intents stay as long, a create among them: without a row or a
   * create nothing says which project the unanswered writes are of, and a revocation of any would take
   * them. The next {@link collectGarbage} after the last answer collects them. A create made after the
   * delete makes the row again: it and the writes after it are not among them.
   */
  applySyncBatch(entries: ReadonlyArray<SyncBaseEntry<V>>): Promise<void>;
  /**
   * Clear a surfaced conflict once the user has decided, and GC its rejected intent. Idempotent.
   * `describeConflict` is what shows one.
   */
  clearConflict(intentId: IntentId): Promise<void>;
  /**
   * Delete the intents that the function `collectGarbage` names, those that no longer overlay a
   * projection: `superseded`, `abandoned`, `confirmed` at-or-below their entity's base revision, and `confirmed` of an entity
   * the feed deleted while the write was unanswered (see {@link applySyncBatch}). Prunes the
   * in-memory log and deletes their `statebloom_intents` rows. A write superseded by an emit that is still
   * persisting stays until that emit has stored its replacement, since a failed emit queues it
   * again. Never collects a `queued` or `pending` intent (a write the server has not answered, sent
   * or not) or a `rejected` one (a conflict or reject still listed). Idempotent, and issues no
   * delete when nothing is collectable.
   *
   * The coordinator runs this itself at the end of every `flush` and `applySyncBatch`, so an
   * application does not need to call it.
   */
  collectGarbage(): Promise<void>;
  /**
   * The user's choice to drop a write surfaced as `'unanswered'`: its intent leaves the log and the
   * `statebloom_intents` table, so its optimistic overlay reverts to base, as for an acknowledged
   * reject, and the writes to its entity held behind it go to the next flush. Those that need the row of
   * a dropped create do not: the server may never have made it, and a row with its id may be another
   * client's. They are refused in the same atomic write: the edits made at revision 1, each listed on
   * `listConflicts` when a row with the id is there and else on `listRejects`, and the writes that name the
   * row as their parent, on `listRejects`. Until the row is
   * deleted the write stays listed and unsent, and `retryUnanswered` leaves it alone. If the delete
   * fails this rejects with the write still listed, and can be called again. A no-op for any other
   * id. Nothing else discards an unanswered write.
   */
  discardUnanswered(intentId: IntentId): Promise<void>;
  /**
   * Command to intent: validate the entity's table and the audit label, append (queued), and
   * persist. A table that {@link CoordinatorOptions.entities} does not name rejects before anything
   * changes, and so does a create that would wait for itself: its parent's own create waits for it,
   * directly or through others, so none of them could ever be sent. The append is immediate;
   * overlapping emits persist one at a time, in call order, each writing exactly the intent it
   * appended. The writes it supersedes are given up in the same atomic write that stores it
   * (`IntentPersistence.write`). If persisting fails, the returned promise rejects and the
   * append is undone: the intent leaves the log (never sent) and the writes it superseded are
   * queued again, except one that a later emit supersedes too. `flush` does not send an intent until its
   * emit has persisted it. An intent whose id is already in the log is ignored, and so is one that was
   * accepted or replaced and has left it; while the first emit of that id is still persisting, a second one
   * settles as the first does, so a resolved `emit` always means the write is stored.
   *
   * A write that needs a row whose create was refused, dropped or not stored is refused and never sent: the
   * page that made it may not have heard yet. An edit or a delete at revision 1 is listed on `listConflicts`
   * with the server's row when one with the id is there, and else on `listRejects`. A write that names the row
   * as its parent is on `listRejects`: its own row is not what is in conflict. For a parent this ends once the
   * notice of the create is dismissed and a row with the id has arrived. For the row's own edits it ends once
   * that row has moved past the revision they can have been made at, or the user keeps a change over it. Both
   * end when the row is created again. The write that keeps the user's change is sent: it names the conflict
   * in `conflictIntentId` and has its `serverRevision`.
   *
   * The log and `statebloom_intents` hold the same copy of `change`, the one JSON reads back: keys holding
   * `undefined` are dropped and `-0` is `0`, at any depth. A change holding a value JSON cannot
   * round-trip rejects before anything changes (see `jsonChange`).
   */
  emit(spec: NewIntent<V, Table>): Promise<void>;
  /**
   * Submit every queued intent to the application's server and apply each result
   * (ack/reject/conflict). At most one write per entity is on the wire, and writes to one entity are
   * sent in the order they were made: a write whose entity has an earlier write still queued or in
   * flight (or an unacknowledged create) is held, and the flush that settles that earlier write sends
   * it, so an overlapping flush resolves without it. A write is held the same way while the create of
   * the parent it names is unacknowledged, when the schema's `entities` name the parent column of its
   * table (`EntityTable.parent`). When the server refuses a create, the writes held behind it are
   * refused with it, each listed on `listRejects`, or on `listConflicts` for an edit or a delete whose id
   * the server has a row with.
   *
   * A failed attempt (the submit throws or resolves without a verdict, or the server answers `retry`)
   * leaves the intent queued and
   * the flush goes on with the other entities' writes; that entity's later writes stay held. After a
   * `retry` verdict the intent waits out the verdict's delay, counted from the end of the flush, then
   * the coordinator flushes it again; a flush that runs before then does not send it. A `rateLimited`
   * verdict (a 429) ends the flush instead, and no flush sends anything until its delay is over. At
   * the retry cap an intent is surfaced on `listRejects`. A write whose submit threw is flushed again
   * after 2 s when the server decided another write in the same flush. When every submit throws, the
   * device looks offline, and the application calls `flush` once the connection returns. A write that is
   * on the wire at that call is sent once more, by the flush that sent it, when its submit throws after all.
   *
   * A write is sent, and shows as `pending`, once its row says so.
   *
   * An answer is stored before it takes effect: the intent stays `pending`, and shows as such, until
   * its row and those of the writes the answer rebases or refuses are written, in one atomic write.
   * If that fails the flush rejects with nothing announced and the intent queued again, so the next
   * flush sends it again by its id and the server repeats its answer.
   *
   * A flush that runs to its end then collects garbage as {@link collectGarbage} does.
   */
  flush(): Promise<void>;
  /** True iff at least one conflict is currently surfaced. */
  hasConflict(): boolean;
  /** True iff at least one write is on `listRejects`. */
  hasReject(): boolean;
  /** True iff at least one intent is currently being retried after a failed attempt. */
  hasRetrying(): boolean;
  /**
   * The conflicts currently surfaced for the user to resolve: the writes the server answered with one, and the
   * edits and deletes that were not sent since their own create was refused or dropped and the server has
   * another row with the id.
   */
  listConflicts(): ReadonlyArray<IntentConflict<V>>;
  /**
   * The writes that did not go through, for a notice: the plain rejects the server refused, then the
   * writes surfaced as unanswered at the retry cap, each with its {@link RejectReason}.
   */
  listRejects(): ReadonlyArray<SurfacedReject<V>>;
  /** Intents currently being retried after a failed attempt, for a calm "queued, retrying"
   * notice; distinct from `listRejects`, since these are still being sent: the coordinator has a flush
   * scheduled for them. A write made or sent while the device is offline is on neither list. */
  listRetrying(): ReadonlyArray<IntentRetrying<V>>;
  /** Project an entity through the current optimistic log (base overlaid by active intent). */
  project(entityTable: string, entityId: EntityId): ProjectedEntity<V> | undefined;
  /**
   * The user's choice to send a write surfaced as `'unanswered'` again: it leaves `listRejects`
   * with its failed attempts reset, and the next flush sends it, then the writes held behind it. A
   * no-op for any other id.
   */
  retryUnanswered(intentId: IntentId): void;
  /** The current reconciliation state (for inspection/tests). */
  snapshot(): IntentLog<V>;
  /**
   * Call `listener` with the new {@link syncState} each time it changes: a write is made, sent,
   * answered, retried, surfaced, acknowledged, discarded or revoked. Changes made in one turn of the
   * event loop are told once, in a microtask, and a state equal to the last one told is not told
   * again. While more than 16 writes are being retried, a flush that gets them accepted tells it each
   * time a 16th of those left were, and when it ends, since each state lists them all. The listener is
   * not called with the state at subscription: read {@link syncState} for that. Returns the function
   * that stops it.
   */
  subscribeSyncState(listener: (state: SyncState<V>) => void): Unsubscribe;
  /** The writes not confirmed yet, {@link listConflicts}, {@link listRejects} and {@link listRetrying}, read together. */
  syncState(): SyncState<V>;
}

export interface CoordinatorOptions<V extends object, Table extends string = never> {
  /** The tables that take writes: the `entities` of the store's `ClientSchema`. */
  entities: EntityTables<Table>;
  /** The log to start from. Default: an empty one. */
  initial?: IntentLog<V>;
  /**
   * Told when a flush nobody awaits rejects: the coordinator's own delayed flush after a failed
   * attempt. Such a flush rejects when the store could not
   * write an intent's status, and the writes stay queued for the next
   * flush. A flush the application calls rejects to its caller instead. Also told when the store could
   * not write the refusal of the writes that waited for a create it did not store: they are listed and
   * not sent all the same. Absent: the error is dropped.
   */
  onFlushError?: (error: unknown) => void;
  /**
   * Told about every exception the submit port threw, and with a `TypeError` about a port that resolved
   * with no {@link ServerResult}: a transport failure, after which `flush`
   * queues the intent again, holds the later writes to its entity behind it and goes on with the
   * other entities. The coordinator cannot tell offline from a port that throws for one intent on
   * every attempt; such an intent reaches the retry cap once the server answers other writes and is
   * surfaced on `listRejects`, and this hook carries each error. Called once the intent is queued
   * again in memory; absent: the error is dropped. What it throws is logged with `console.error`, and
   * the flush goes on.
   */
  onSubmitError?: (intentId: IntentId, error: unknown) => void;
  persistence: IntentPersistence<V>;
  /**
   * How many failed attempts at one intent the coordinator makes before it surfaces the intent on
   * `listRejects` as `'unanswered'` and stops sending it. An attempt fails when the submit throws or
   * the server answers `retry`, and it counts when the server accepted or refused another write in the same
   * flush. One answered `retry` without `rateLimited` also counts when the server decided any write since
   * the attempt before. When it decided none, the device is offline or the server is down, which says
   * nothing about the write: it is sent again when the connection or the server returns. So while no other
   * write is decided, a write is retried without end. A whole number from 1, or `Infinity` to never give
   * a write up; any other throws a `RangeError`. Default {@link DEFAULT_RETRY_ATTEMPT_CAP}.
   */
  retryAttemptCap?: number;
  /**
   * Schedules a delayed callback; defaults to `setTimeout`. Injectable so tests can use a
   * fake/synchronous scheduler instead of real timers, like the other injected ports of this
   * module.
   */
  scheduleRetry?: (fn: () => void, delayMs: number) => void;
  submit: IntentSubmitPort<V>;
  /**
   * How long a submit may take, in ms. After that it counts as one that threw: the coordinator aborts
   * the signal it gave the port, reports a `TimeoutError` to `onSubmitError`, queues the write again and
   * goes on with the next one. An answer that still arrives is ignored; the replay of the write by its
   * id brings it again. Above 0 and at most 2^31 - 1, the longest a timer can wait; any other throws a
   * `RangeError`. Default {@link DEFAULT_SUBMIT_TIMEOUT_MS}.
   */
  submitTimeoutMs?: number;
  /**
   * Trace the write path: each emit's persistence and each submit's round trip become spans, children
   * of the `trace` context their intent was emitted with (`NewIntent.trace`), so a write flushed or
   * replayed later still joins the trace of the action that made it. The number of `queued` intents
   * (the backlog, an offline one included) is the `intent`/`queued` gauge (`recordGauge`), sampled
   * when it changes, and once at creation for a log that is not empty. Omit to trace nothing.
   */
  trace?: TraceOptions;
  /**
   * The single workspace this coordinator's log belongs to: the one its host store was booted for.
   * Not a filter applied to a mixed log: the store owns one PGlite database per workspace and user
   * and is torn down and rebuilt when the active workspace changes, so a log never holds two
   * workspaces' intents. A revocation is checked against it.
   */
  workspaceId: WorkspaceId;
}

/** An intent's trace context and the trace-clock time it last entered the queue. */
interface IntentTrace {
  queuedAt: number;
  readonly trace: string | undefined;
}

/** Semantic audit label: lowercase dotted segments, e.g. `task.status.update`. */
const AUDIT_LABEL = /^[a-z][a-z0-9]*(?:\.[a-z0-9]+)+$/;
export function isSemanticAuditLabel(label: string): boolean {
  return AUDIT_LABEL.test(label);
}

/**
 * The stored steps of a coordinator. `coordinator.atomic.test.ts` fails each at every statement: its
 * cases are typed by this list, so a new step needs one.
 */
export type Transition =
  | 'answer'
  | 'claim'
  | 'collect'
  | 'discard'
  | 'dismiss'
  | 'emit'
  | 'revoke'
  | 'stage'
  | 'sync';

/** What one stored step changed, told once it is stored and the log has it. */
export interface Committed {
  readonly entities: ReadonlyArray<RevokedEntity>;
  /** The tables any row of which may have changed, besides those of `entities`. */
  readonly tables: ReadonlyArray<string> | 'all';
  readonly transition: Transition;
  /** The write an `emit` stored. */
  readonly write?: IntentId;
}

/** A sync batch of one table, as `createSyncBackSink` read it. */
export interface SyncedBatch<V> {
  readonly entries: ReadonlyArray<SyncBaseEntry<V>>;
  /** The table whose rows held in `base` all go before `entries` apply: the batch held a `reset`. */
  readonly reset?: string;
  /** The table of a batch of the feed, which is refused while the table waits for a snapshot. */
  readonly table?: string;
}

/** What the rest of the package needs of a coordinator and an application does not. */
interface CoordinatorInternals<V> {
  /**
   * `applySyncBatch` with the reset of a table. `store` writes the batch's rows and, in the same
   * transaction, runs the function it is given, which deletes the intents the batch collects. Without
   * it the rows are written already, and only the intents are left to delete. `since` is as for
   * `storeRows`.
   */
  applySynced(
    batch: SyncedBatch<V>,
    store?: (
      removeIntents: (tx?: Pick<PgliteTransaction, 'query'>) => Promise<void>
    ) => Promise<void>,
    since?: number
  ): Promise<void>;
  /**
   * The entities of `entityTable` with a create or delete `confirmed` before `moment` (`batch-arrival.ts`),
   * by their `idKey`. No row of theirs may ever arrive to let the write go.
   */
  confirmedWithoutRow(entityTable: string, moment: number): ReadonlyMap<string, EntityId>;
  /**
   * Runs `purge`, which deletes the log's rows, behind every step already under way, then
   * drops everything the coordinator holds in memory but the synced rows of the tables `kept`. Until `purge` resolves nothing is dropped, so if
   * it rejects the log is as it was. No write is sent or stored while it runs, and one emitted
   * meanwhile goes with the rest.
   */
  discard(purge: () => Promise<void>, kept?: ReadonlySet<string>): Promise<void>;
  /**
   * Calls `listener` after each stored step, one listener per coordinator. A query over the store
   * run from then on sees the step. The listener must not throw.
   */
  onCommit(listener: (committed: Committed) => void): void;
  /**
   * Calls `listener` when writes of an entity are `queued` again in memory without a stored step: an attempt
   * failed, or an emit that replaced them was not stored. As for {@link onCommit}, one listener that must
   * not throw.
   */
  onRequeue(listener: (entity: RevokedEntity) => void): void;
  /** How many revocations the store has had since it was opened. */
  revocations(): number;
  /**
   * Runs `purge`, which deletes a project from the store, behind every step already under
   * way, then drops what it deleted from memory: the intents of its `entities`, with their surfaced
   * conflicts and rejects, retry bookkeeping and `base` rows, and the `statebloom_intents` it names. If it
   * rejects the log is as it was. A write of one of those entities emitted meanwhile is not stored, and
   * goes with the rest.
   *
   * A table it left `incomplete` takes no synced batch from then on until one with a `reset`: only a snapshot
   * has the rows of other projects that went. The feed is told by the rejection of its batch.
   */
  revoke(purge: () => Promise<RevokedWrites>): Promise<void>;
  /**
   * Runs `store`, which writes synced rows that no write is made to, behind every step already
   * under way: rows of `into.table`, after a `reset` or not, or without `into`, rows a later chunk of the
   * batch puts in place. Rejects
   * and stores nothing when `revocations()` is no longer `since`, what it was when the batch arrived:
   * the rest of the batch may hold what was revoked.
   */
  storeRows(
    store: () => Promise<void>,
    since: number,
    into?: { readonly isReset: boolean; readonly table: string }
  ): Promise<void>;
  readonly workspaceId: WorkspaceId;
}
const internals = new WeakMap<object, CoordinatorInternals<never>>();
/** The numbers of `options`, or their defaults. Throws for one the coordinator cannot use. */
export function attemptLimits({
  retryAttemptCap = DEFAULT_RETRY_ATTEMPT_CAP,
  submitTimeoutMs = DEFAULT_SUBMIT_TIMEOUT_MS,
}: Pick<CoordinatorOptions<never>, 'retryAttemptCap' | 'submitTimeoutMs'>) {
  checkCount('retryAttemptCap', retryAttemptCap, 1);
  checkTimer('submitTimeoutMs', submitTimeoutMs);
  return { retryAttemptCap, submitTimeoutMs };
}

/**
 * The write-path coordinator over `options`. It has no schema, so it takes an entity id as it is spelled:
 * spell the ids of an integer column as the column prints them (`8`, not `08`), or they are two entities in
 * its log. `bootCoordinator` reads the column types and does this itself.
 */
export function createWritePathCoordinator<V extends object, Table extends string = never>(
  options: CoordinatorOptions<V, Table>
): WritePathCoordinator<V, Table> {
  return buildCoordinator(options, (_table, id) => id);
}

/**
 * {@link createWritePathCoordinator} for a caller that knows the id columns. `idOf` gives an id of a table as
 * the column prints it, so that the log names the row by the id its synced row and `statebloom_intents` have.
 */
export function buildCoordinator<V extends object, Table extends string = never>(
  options: CoordinatorOptions<V, Table>,
  idOf: (table: string, id: EntityId) => EntityId
): WritePathCoordinator<V, Table> {
  const { entities, persistence, submit: submitPort, workspaceId } = options;
  const { retryAttemptCap, submitTimeoutMs } = attemptLimits(options);
  const scheduleRetry =
    options.scheduleRetry ?? ((fn: () => void, delayMs: number) => setTimeout(fn, delayMs));
  // `state.log` is the log. A step that touches one entity uses `get`, `of` and `update`, whose work
  // does not grow with the log.
  const state = createLogIndex(options.initial ?? createLog<V>());
  // The writes whose attempts failed. Their delays are on the clock of `now`.
  const retries = createRetries<V>();
  // How many writes the server has accepted or refused, in any flush.
  let decisions = 0;
  // Until when, on the same clock, a `rateLimited` verdict keeps every flush from sending.
  let pausedUntil = 0;
  // When the one pending `scheduleRetry` callback is due, and when the last one that ran was. A timer
  // may run a little before its time, or at once in a test, so the clock is never behind it.
  let armedFor: number | undefined;
  let wokenAt = 0;
  function now(): number {
    return Math.max(Math.round(performance.now()), wokenAt);
  }
  // `listRejects`' list, rebuilt only once one of the two it is made of changed.
  let listedRejects:
    | {
        readonly list: ReadonlyArray<SurfacedReject<V>>;
        readonly refused: ReadonlyArray<IntentReject<V>>;
        readonly unanswered: ReadonlyArray<SurfacedReject<V>>;
      }
    | undefined;
  // In memory only, like the retry bookkeeping, and kept only while tracing: the encoded trace
  // context each intent was emitted with, and when it last entered the queue (its emit, or its
  // requeue after a transport failure or a `retry` verdict) on the trace clock.
  const intentTraces = new Map<IntentId, IntentTrace>();
  const tracing =
    options.trace === undefined || options.trace.enabled === false ? null : options.trace;
  // Runs `fn` as a span under the context `queued.trace` names (none, malformed: a new trace), with
  // the wait since `queued.queuedAt` as its `queuedMs`; `fn` alone when tracing is off.
  function inSpan<T>(
    op: string,
    boundary: string,
    queued: IntentTrace | undefined,
    fn: () => Promise<T>
  ): Promise<T> {
    if (tracing === null) return fn();
    const encoded = queued?.trace;
    const parent = encoded === undefined ? undefined : traceParent({ trace: encoded });
    return traced(
      boundary,
      op,
      {},
      tracing.sink,
      fn,
      spanOptions(tracing, parent, queued?.queuedAt)
    );
  }
  // `subscribeSyncState` listeners, whether a microtask is already due to tell them, and the state
  // they were last told (or read when the first of them subscribed), so an equal one is not told.
  const syncStateListeners = new Set<(state: SyncState<V>) => void>();
  let syncStateDue = false;
  let toldSyncState: SyncState<V> | undefined;
  function syncStateChanged(): void {
    if (syncStateListeners.size === 0 || syncStateDue) return;
    syncStateDue = true;
    queueMicrotask(() => {
      syncStateDue = false;
      untoldAcks = 0;
      if (syncStateListeners.size === 0) return;
      const state = coordinator.syncState();
      if (toldSyncState !== undefined && sameSyncState(toldSyncState, state)) return;
      toldSyncState = state;
      tell(syncStateListeners, state);
    });
  }
  // After a transition that may have changed how many writes are unanswered: sample the backlog and
  // tell the sync-state listeners. One between `queued` and `pending` needs only the sample.
  function transitioned(): void {
    sampleQueued();
    syncStateChanged();
  }
  // The acks since the listeners were last told. Each state carries the whole list of retried writes,
  // so telling it for every ack of a long list would cost the square of its length. It is told once the
  // acks are a 16th of the list, for each one up to 16 writes, and when the flush ends.
  let untoldAcks = 0;
  function acknowledged(): void {
    sampleQueued();
    untoldAcks += 1;
    if (untoldAcks * 16 >= retries.retryingCount) syncStateChanged();
  }
  // The last `intent`/`queued` gauge sample: a sample is recorded only when the count changes.
  let queuedSampled = 0;
  // Samples the backlog after a transition that may have changed it.
  function sampleQueued(): void {
    if (tracing === null) return;
    const { queued } = state.unanswered();
    if (queued === queuedSampled) return;
    queuedSampled = queued;
    recordGauge('intent', 'queued', queued, tracing.sink, spanOptions(tracing));
  }
  // Writes to the entity of `it` are queued again in memory, which no stored step tells of.
  function returned(it: Intent<Partial<V>>): void {
    sampleQueued();
    requeueListener?.(entityOf(it));
  }
  // An attempt at the intent failed: its next submit's wait counts from now.
  function requeued(it: Intent<Partial<V>>): void {
    const queued = intentTraces.get(it.id);
    if (queued !== undefined && tracing !== null) queued.queuedAt = spanClock(tracing);
    returned(it);
  }
  // Bumped by every `dropLog`. A flush captures this once per intent
  // and re-checks it after each await, so a flush parked across a revocation abandons the intent it
  // was carrying instead of writing it back. The re-read guard in `flush` cannot help here: an
  // intent parked inside `submitPort.submit` was claimed before the revocation, so it is already past
  // that check, and its captured `it` object still holds the revoked workspace's `change`, the same
  // field content `dropLog` purges `base` to protect.
  //
  // A counter rather than a boolean because the coordinator keeps serving (a revoked workspace can be
  // re-granted), so a latch would poison every later flush.
  let revocationGeneration = 0;
  // Bumped by every `discard` and `revoke`, once it is stored.
  let revocations = 0;
  let commitListener: ((committed: Committed) => void) | undefined;
  let requeueListener: ((entity: RevokedEntity) => void) | undefined;
  // How often the application has called `flush`.
  let flushesAsked = 0;
  // The last stored step on the chain. It never rejects, so one step's failure rejects only its own
  // caller and the next still runs.
  let tail: Promise<void> = Promise.resolve();

  /** One stored step, read from the log at its turn. */
  interface StoredStep {
    /** Changes the log, which may have changed during `store`, to what is stored now. */
    apply(): void;
    /** Read once `store` has resolved. */
    readonly changed: Omit<Committed, 'transition'>;
    /** Writes the step, whole or not at all. */
    store(): Promise<void>;
  }

  // Every stored step runs here, one at a time and in call order, so rows change in the order the
  // log does, and nothing is reported before it is stored. Three shapes:
  //  - store first (an answer, a dismissal, a chunk of a sync batch, a collection, a revocation, a
  //    discard): `plan` reads the change from the log at its turn, and the log takes it once it is
  //    stored;
  //  - append first (`emit`): the log has the write already, since later writes of the same task read
  //    it, and `undo` takes it back when it is not stored;
  //  - claim (`flush`): the write is taken in `claimed`, and the log says `pending` once the row does.
  // A `plan` that returns undefined has nothing to store.
  function commit(
    transition: Transition,
    plan: () => StoredStep | undefined,
    undo?: () => void
  ): Promise<void> {
    const run = tail.then(async () => {
      let step: StoredStep | undefined;
      try {
        step = plan();
        await step?.store();
      } catch (error) {
        undo?.();
        throw error;
      }
      if (step === undefined) return;
      const { changed } = step;
      step.apply();
      commitListener?.({ ...changed, transition });
    });
    tail = run.catch(() => {});
    return run;
  }

  async function removeRows(
    ids: ReadonlyArray<IntentId>,
    tx?: Pick<PgliteTransaction, 'query'>
  ): Promise<void> {
    if (ids.length > 0) await persistence.write([{ op: 'remove', ids }], tx);
  }

  // The entities of the intents `ids`, each once.
  function entitiesOf(ids: ReadonlyArray<IntentId>): ReadonlyArray<RevokedEntity> {
    const entities = new Map<string, RevokedEntity>();
    for (const id of ids) {
      const it = state.get(id);
      if (it !== undefined) entities.set(entityKey(it), entityOf(it));
    }
    return [...entities.values()];
  }

  // The `rowKey` of the row a write names as its parent, by the column the schema's `entities` declare
  // for its table. Read from the change, so a stored write needs nothing more to be held again.
  function parentOf(it: Pick<Intent<Partial<V>>, 'change' | 'entityTable'>): string | undefined {
    const { entityTable } = it;
    if (!Object.hasOwn(entities, entityTable)) return undefined; // a write of `initial`, unchecked
    const entity: EntityTables[string] = entities[entityTable as Table];
    if (typeof entity !== 'object' || entity.parent === undefined) return undefined;
    const { column, table } = entity.parent;
    const id = (it.change as Record<string, unknown>)[column];
    return typeof id === 'string' || typeof id === 'number'
      ? rowKey(table, idOf(table, String(id) as EntityId))
      : undefined;
  }

  // Whether the unacknowledged creates of `parent` and of the rows above it lead back to the row `key`,
  // whose create would then wait for itself (`heldBehind`). A row that names itself waits for nothing.
  function isAncestor(key: string, parent: string | undefined): boolean {
    const seen = new Set<string>();
    let above = parent === key ? undefined : parent;
    while (above !== undefined && above !== key && !seen.has(above)) {
      seen.add(above);
      const insert = state.of(above).intents.find(isUnackedInsert);
      above = insert && parentOf(insert);
    }
    return above === key;
  }

  // Writes a flush has taken and not yet stored as `pending`. They read `queued` until then, and no
  // other flush takes them.
  const claimed = new Set<IntentId>();
  // Intents whose emit has not finished persisting them, each with that emit's outcome, which a
  // second emit of the id shares. `flush` leaves them queued: if the insert fails, `emit` rolls the
  // intent back and rejects, so it must not be on the wire by then.
  const unpersisted = new Map<IntentId, Promise<void>>();
  // Each intent an emit that is still persisting has superseded, with the id of that emit's intent.
  // A failed emit queues these writes again (`rollbackEmit`), so `collectGarbage` keeps them until it is stored.
  const supersededByUnpersisted = new Map<IntentId, IntentId>();
  // The same by the id of the emit's intent: the writes its insert gives up.
  const replacements = new Map<IntentId, IntentId[]>();
  // Writes superseded in memory by an emit still persisting whose rows a refused create has turned
  // `rejected`, with the server's row of those that are conflicts: if that emit fails, they come back as
  // refused rather than queued.
  const refusedWhileSuperseded = new Map<IntentId, BaseRow<V> | undefined>();
  // The dismissals whose delete is under way, by intent id.
  const dismissals = new Map<IntentId, Promise<void>>();
  // For each write the server had not answered when a project was revoked, the test of each such
  // revocation: its answer may hold a row of the project (see `settle`).
  const revokedSinceSent = new Map<IntentId, Array<RevokedWrites['namesProject']>>();
  // When the server's ack of each confirmed write in the log was stored; see `batch-arrival.ts`. A write
  // confirmed in the log the coordinator started from has no entry.
  const confirmedAt = new Map<IntentId, number>();
  // Queued writes a flush skipped because a write to their entity, or the create of their parent, was
  // still unsettled, by the `rowKey` of the entity that write is of (see `heldBehind`). Whichever flush
  // settles that write sends them, so a write held by an overlapping flush is not stranded until some
  // later `flush()` call. An id may stay here after its write was sent or dropped: a flush reads each
  // write again before it sends it.
  const heldWrites = new Map<string, Set<IntentId>>();
  // The base map `log` carries, while this coordinator allocated it and has not handed it out
  // since. A sync writes into it in place, so one row costs O(1) rather than a copy of every
  // synced row. Any other map (the caller's `initial`, or one a `snapshot()` returned) is copied
  // once by the next sync, which then owns the copy: a log anyone else holds never changes. Every
  // machine transition passes `log.base` on by reference, so this stays the live map until then.
  let ownedBase: Map<string, SyncBaseRow<V>> | undefined;

  function writableBase(): Map<string, SyncBaseRow<V>> {
    if (ownedBase === undefined || ownedBase !== state.base) ownedBase = new Map(state.base);
    return ownedBase;
  }

  // Entities, by `rowKey`, the feed deleted while they still had writes the server had not answered, each with
  // the writes it had then. Their confirmed writes have no row coming to let them go, so `garbage` collects
  // them once the last of those is answered. An entity leaves the map when a row for it arrives, or when none
  // of its writes is unanswered any more.
  const deletedWhileUnanswered = new Map<string, ReadonlySet<IntentId>>();

  // Whether `it`, a write in the log, was made on the row of its entity that the feed deleted. A create made
  // since makes the row again, so a row is coming for it and for the writes after it.
  function isOfDeletedRow(it: Intent<Partial<V>>): boolean {
    const key = entityKey(it);
    const held = deletedWhileUnanswered.get(key);
    if (held === undefined) return false;
    const { intents } = state.of(key);
    const again = intents.findIndex((own) => own.op === 'create' && !held.has(own.id));
    return again === -1 || intents.indexOf(it) < again;
  }
  // Confirmed writes whose rows a step deleted while a write to their entity was emitted. They stay in the
  // log, and that emit stores them again with its own. If it fails and no other emit of the entity is
  // waiting, they leave the log. A revocation before then stores them first: it reads only the store.
  const unstored = new Set<IntentId>();

  // Entities, by `rowKey`, whose create was refused, dropped or not stored, until they are created again. A page
  // that has not heard, or a form left open, may still write to them. Each with the highest revision such a write
  // can expect: 1, or that of another client's row that was under the create when it was refused or not stored.
  // 0 once the user kept a change over such a row.
  const unmade = new Map<string, number>();

  function markUnmade(key: string, revision = state.base.get(key)?.revision ?? 1): void {
    unmade.set(key, Math.max(unmade.get(key) ?? 1, revision));
  }

  // Whether the row the page last made for the entity `key` does not exist. While the refusal of its create is
  // listed, a row with the id does not say otherwise: the page may have made its write before it heard of either.
  function isUnmade(key: string): boolean {
    const insert = state.of(key).intents.findLast((it) => it.op === 'create');
    if (insert !== undefined) return insert.status === 'rejected';
    return unmade.has(key) && !state.base.has(key);
  }

  // Whether the write to the entity `key` may have been made on a row of the page's that does not exist. A row
  // with the id that has not moved past what such a write can expect does not tell it from an edit of that row.
  function isOnUnmade(
    key: string,
    { expectedRevision, op }: Pick<NewIntent<V>, 'expectedRevision' | 'op'>
  ): boolean {
    if (op === 'create') return false;
    const insert = state.of(key).intents.findLast((it) => it.op === 'create');
    if (insert !== undefined && insert.status !== 'rejected') return false;
    // A log the coordinator started from can hold a refused create that was never marked.
    const limit = unmade.get(key) ?? (insert === undefined ? 0 : 1);
    if (expectedRevision > limit) return false;
    if (insert !== undefined) return true;
    const row = state.base.get(key);
    return row === undefined || row.revision <= limit;
  }

  // How a new write to the entity `key` is refused when it needs a row whose create did not happen, its own or
  // its parent's: with the server's row to choose against, if any. Undefined when it needs none. One that names
  // such a parent is refused without a row: the choice about its own would not give it a parent.
  function refusalOf(
    key: string,
    write: Pick<
      NewIntent<V>,
      'change' | 'conflictIntentId' | 'entityId' | 'entityTable' | 'expectedRevision' | 'op'
    >
  ): { readonly row: BaseRow<V> | undefined } | undefined {
    const parent = parentOf(write);
    if (parent !== undefined && parent !== key && isUnmade(parent)) return { row: undefined };
    if (!isOnUnmade(key, write) || answersConflict(key, write)) return undefined;
    return { row: rowInstead(state.of(key), write) };
  }

  // Whether the write names a listed conflict of `key`, with the server's row that the user saw there. One that
  // is being cleared is answered already.
  function answersConflict(
    key: string,
    {
      conflictIntentId,
      expectedRevision,
    }: Pick<NewIntent<V>, 'conflictIntentId' | 'expectedRevision'>
  ): boolean {
    return (
      conflictIntentId !== undefined &&
      !dismissals.has(conflictIntentId) &&
      state.conflicts.some(
        (it) =>
          it.intentId === conflictIntentId &&
          entityKey(it) === key &&
          it.serverRevision === expectedRevision
      )
    );
  }

  // The writes `dependents`, which need the row of the refused or dropped `insert`, as `refusalOf` refuses them.
  // `log` has the server's rows.
  function refusalsUnder(
    log: IntentLog<V>,
    insert: Intent<Partial<V>>,
    dependents: ReadonlyArray<Intent<Partial<V>>>
  ): RefusedWrites<V> {
    const missing = new Set(
      [insert, ...dependents].filter((it) => it.op === 'create').map(entityKey)
    );
    return new Map(
      dependents.map((it) => {
        const parent = parentOf(it);
        const lacksParent =
          parent !== undefined &&
          parent !== entityKey(it) &&
          (missing.has(parent) || isUnmade(parent));
        return [it.id, lacksParent ? undefined : rowInstead(log, it)];
      })
    );
  }

  // What stores `refused`: one change for the plain refusals, and one for each row.
  function refusalChanges(refused: RefusedWrites<V>): IntentChange<V>[] {
    const byRow = new Map<BaseRow<V> | undefined, IntentId[]>();
    for (const [id, row] of refused) {
      const ids = byRow.get(row);
      if (ids === undefined) byRow.set(row, [id]);
      else ids.push(id);
    }
    return [...byRow].map(([row, ids]) => ({
      op: 'update',
      ids,
      set: {
        status: 'rejected',
        ...(row !== undefined && { conflict: { revision: row.revision, value: row.value } }),
      },
    }));
  }

  // The unsent writes that need the row of `dropped`, which the user drops unanswered. With another create of
  // the entity in the log they wait for that one's answer.
  function dependentsOfDropped(dropped: Intent<Partial<V>>): RefusedWrites<V> {
    if (!isUnackedInsert(dropped)) return new Map();
    const { intents } = state.of(entityKey(dropped));
    if (intents.some((it) => it.id !== dropped.id && isUnackedInsert(it))) return new Map();
    const dependents = insertDependents(state.log, dropped, parentOf, true).filter(isWaiting);
    return refusalsUnder(state.log, dropped, dependents);
  }

  // Whether the server has not answered some write to the entity `key`, leaving out the writes `without`.
  function isUnanswered(key: string, without?: ReadonlySet<IntentId>): boolean {
    return state
      .of(key)
      .intents.some(
        (it) => (it.status === 'queued' || it.status === 'pending') && without?.has(it.id) !== true
      );
  }

  // A batch is applied in several steps, and a revocation can come between two of them.
  function refuseRevoked(since: number): void {
    if (revocations !== since) {
      throw new Error(
        '[sync] access was revoked while the batch was applied: the rest of it was not stored'
      );
    }
  }

  // The tables a revocation took rows from that may be another project's; see `revoke`.
  const incomplete = new Set<string>();
  function refuseIncomplete(table: string): void {
    if (incomplete.has(table)) {
      throw new Error(
        `[sync] a revocation removed rows of "${table}" that may be of another project: start the feed ` +
          'again, so that it sends a snapshot (a `reset` and every row)'
      );
    }
  }

  const applySynced: CoordinatorInternals<V>['applySynced'] = async (
    { entries, reset, table },
    store = (removeIntents) => removeIntents(),
    since = revocations
  ) => {
    await commit('sync', () => {
      refuseRevoked(since);
      if (reset === undefined && table !== undefined) refuseIncomplete(table);
      const held = (key: string): SyncBaseRow<V> | undefined => {
        const row = state.base.get(key);
        return row?.entityTable === reset ? undefined : row;
      };
      const outcome = syncOutcome({ get: held }, entries);
      const { gone, remade, rows } = outcome;
      const ids = garbage(
        { get: (key) => rows.get(key) ?? (gone.has(key) ? undefined : held(key)) },
        (key, it) => gone.has(key) || remade.has(key) || isOfDeletedRow(it)
      );
      const entities = new Map(entitiesOf(ids).map((it) => [rowKey(it.table, it.id), it]));
      for (const entry of entries) {
        entities.set(rowKey(entry.entityTable, entry.entityId), entityOf(entry));
      }
      return {
        store: () => store((tx) => removeRows(ids, tx)),
        apply() {
          const base = writableBase();
          if (reset !== undefined) {
            incomplete.delete(reset);
            for (const [key, row] of base) if (row.entityTable === reset) base.delete(key);
          }
          writeOutcome(base, outcome);
          state.log = {
            base,
            intents: state.log.intents,
            conflicts: state.conflicts,
            rejects: state.rejects,
          };
          for (const key of gone) {
            if (!isUnanswered(key)) continue;
            deletedWhileUnanswered.set(key, new Set(state.of(key).intents.map((it) => it.id)));
          }
          for (const key of rows.keys()) deletedWhileUnanswered.delete(key);
          dropCollected(ids);
          forgetAnsweredDeletes();
        },
        changed: {
          entities: [...entities.values()],
          tables: reset === undefined ? [] : [reset],
        },
      };
    });
  };

  async function applySyncBatch(entries: ReadonlyArray<SyncBaseEntry<V>>): Promise<void> {
    if (entries.length > 0) await applySynced({ entries });
  }

  // The writes that were collected once they were settled or replaced. An application that repeats an emit it
  // got no answer to may do so after that, and an old write must not come after the ones made since.
  const collected = new Set<IntentId>();

  // Removes the intents `ids` from the in-memory log, whatever their status, with their notices and
  // bookkeeping. Their rows are gone already, or are the caller's to delete.
  function dropIntents(ids: ReadonlyArray<IntentId>): void {
    if (ids.length === 0) return;
    const dropped = new Set(ids);
    for (const id of dropped) {
      const status = state.get(id)?.status;
      if (status === 'confirmed' || status === 'superseded') collected.add(id);
    }
    state.log = {
      base: state.base,
      intents: state.log.intents.filter((it) => !dropped.has(it.id)),
      conflicts: withoutIntents(state.conflicts, dropped),
      rejects: withoutIntents(state.rejects, dropped),
    };
    for (const id of dropped) {
      retries.forget(id);
      intentTraces.delete(id);
      revokedSinceSent.delete(id);
      confirmedAt.delete(id);
      unstored.delete(id);
    }
    transitioned();
  }

  // `dropIntents` for a step that deleted the rows of `ids`, but the confirmed writes of an entity without a
  // row that got a new write meanwhile: see `unstored`.
  function dropCollected(ids: ReadonlyArray<IntentId>): void {
    const removed = new Set(ids);
    const isNeeded = (id: IntentId): boolean => {
      const it = state.get(id);
      if (it?.status !== 'confirmed') return false;
      const key = entityKey(it);
      return !state.base.has(key) && isUnanswered(key, removed);
    };
    const needed = ids.filter(isNeeded);
    for (const id of needed) {
      unstored.add(id);
      removed.delete(id);
    }
    dropIntents([...removed]);
  }

  // Whole-log discard, `base` included. `base` holds last-synced field values (title, description,
  // every synced column) for every entity this session touched, so carrying it through a revocation would
  // leave the revoked workspace's content readable in memory. The rows of the tables `kept` stay, as they do in
  // the store.
  function dropLog(kept: ReadonlySet<string>): void {
    const base = new Map([...state.base].filter(([, row]) => kept.has(row.entityTable)));
    state.log = { base, intents: [], conflicts: [], rejects: [] };
    transitioned();
    retries.clear();
    intentTraces.clear();
    pausedUntil = 0;
    heldWrites.clear();
    revokedSinceSent.clear();
    confirmedAt.clear();
    unstored.clear();
    deletedWhileUnanswered.clear();
    unmade.clear();
    for (const table of incomplete) if (!kept.has(table)) incomplete.delete(table);
    // Invalidate every flush currently parked mid-submit; see `revocationGeneration`.
    revocationGeneration += 1;
  }

  // The intents to collect over the rows `base` gives: what `collectGarbage` selects, except a write
  // superseded by an emit still persisting, and the confirmed writes whose row `isDeleted` says the feed
  // deleted. While a write to the entity is unanswered they stay, since they alone say which project it
  // is of, until a new row says so.
  function garbage(
    base: Pick<ReadonlyMap<string, SyncBaseRow<V>>, 'get'>,
    isDeleted: (key: string, it: Intent<Partial<V>>) => boolean
  ): ReadonlyArray<IntentId> {
    const ids = new Set(
      garbageOver(state.log.intents, base).filter((id) => !supersededByUnpersisted.has(id))
    );
    for (const it of state.log.intents) {
      if (it.status !== 'confirmed') continue;
      const key = entityKey(it);
      if (isDeleted(key, it) && (base.get(key) !== undefined || !isUnanswered(key))) ids.add(it.id);
    }
    return [...ids];
  }

  function currentGarbage(): ReadonlyArray<IntentId> {
    return garbage(state.base, (_key, it) => isOfDeletedRow(it));
  }

  // Forgets the deletes of entities none of whose writes is unanswered any more, once no confirmed write is left
  // to collect: a dismissal can come between the last answer and the collection at the end of its flush.
  function forgetAnsweredDeletes(): void {
    for (const key of deletedWhileUnanswered.keys()) {
      const isDone = (it: Intent<Partial<V>>): boolean =>
        it.status !== 'confirmed' || !isOfDeletedRow(it);
      if (!isUnanswered(key) && state.of(key).intents.every(isDone)) {
        deletedWhileUnanswered.delete(key);
      }
    }
  }

  // Deletes the rows of the intents `select` finds at its turn, then drops them from the log.
  function collect(select: () => ReadonlyArray<IntentId>): Promise<void> {
    return commit('collect', () => {
      const ids = select();
      if (ids.length === 0) return undefined;
      return {
        store: () => removeRows(ids),
        apply() {
          dropCollected(ids);
          forgetAnsweredDeletes();
        },
        changed: { entities: entitiesOf(ids), tables: [] },
      };
    });
  }

  async function collectGarbage(): Promise<void> {
    if (currentGarbage().length > 0) await collect(currentGarbage);
    else forgetAnsweredDeletes();
  }

  function confirmedWithoutRow(entityTable: string, moment: number): ReadonlyMap<string, EntityId> {
    return new Map(
      state.log.intents
        .filter(
          (it) =>
            it.status === 'confirmed' &&
            it.op !== 'update' &&
            it.entityTable === entityTable &&
            (confirmedAt.get(it.id) ?? 0) < moment
        )
        .map((it) => [idKey(it.entityId), it.entityId])
    );
  }

  // Whether the row of `it` says `queued`, or will: a write that only an emit still persisting has
  // superseded is queued again if that emit fails. So an answer that
  // changes the queued writes changes it too.
  function isWaiting(it: Intent<Partial<V>>): boolean {
    return it.status === 'queued' || supersededByUnpersisted.has(it.id);
  }

  // Stores the server's answer to the in-flight intent `id`, then applies it to the log, so memory
  // never holds an answer the store does not. Every insert ahead of it has landed, so its write
  // reaches those rows, and an insert behind it stores the intent as the answer left it (see `emit`).
  // Rejects with the log as it was.
  //
  // A conflict whose row names a project revoked since the write was sent is applied as a refusal:
  // the user still learns that the write did not go through, and the project's row is kept nowhere.
  //
  // Gives the `rowKey`s of the other entities whose writes it refused: what waited for those can be sent.
  async function settle(id: IntentId, answer: ServerResult<V>): Promise<ReadonlySet<string>> {
    const refusedKeys = new Set<string>();
    await commit('answer', () => {
      const answering = state.get(id);
      if (answering === undefined) return undefined; // revoked while it was answered
      const { entityTable } = answering;
      const key = entityKey(answering);
      const before = state.of(key);
      // Only the refusal of an insert reaches the writes of other entities.
      const isInsert = answer.kind !== 'ack' && isUnackedInsert(answering);
      const namesRevoked =
        answer.kind === 'conflict' &&
        revokedSinceSent
          .get(id)
          ?.some((namesProject) => namesProject(answer.serverValue, entityTable));
      const result: ServerResult<V> = namesRevoked === true ? { kind: 'reject' } : answer;
      const answered = applyServerResult(before, id, result, () => [], isWaiting);
      const settled = answered.intents.find((it) => it.id === id);
      if (answered === before || settled === undefined) return undefined;
      const dependents = isInsert ? insertDependents(state.log, answering, parentOf) : [];
      const refused = refusalsUnder(answered, answering, dependents.filter(isWaiting));
      const changes: IntentChange<V>[] = [
        {
          op: 'update',
          ids: [id],
          set: {
            status: settled.status,
            ...(settled.serverRevision !== undefined && {
              serverRevision: settled.serverRevision,
            }),
            // A revocation reads from the snapshot which project the conflict belongs to.
            ...(result.kind === 'conflict' && {
              conflict: { revision: result.serverRevision, value: result.serverValue },
            }),
          },
        },
      ];
      if (result.kind === 'ack') {
        const rebased = new Set(rebasedIds(before, answered));
        for (const op of ['update', 'delete'] as const) {
          const ids = answered.intents.filter((it) => rebased.has(it.id) && it.op === op);
          if (ids.length === 0) continue;
          changes.push({
            op: 'update',
            ids: ids.map((it) => it.id),
            set: { expectedRevision: result.serverRevision, op },
          });
        }
      }
      changes.push(...refusalChanges(refused));
      return {
        store: () => persistence.write(changes),
        apply() {
          // With those made since: their own inserts, behind this step, store them as refused.
          const insert = isInsert ? state.get(id) : undefined;
          const under = insert === undefined ? [] : insertDependents(state.log, insert, parentOf);
          state.update(key, (log) => applyServerResult(log, id, result, () => [], isWaiting));
          if (insert !== undefined) {
            markUnmade(key);
            state.log = refuse(state.log, refusalsUnder(state.log, insert, under));
          }
          for (const refusedId of refused.keys()) {
            const dependent = state.get(refusedId);
            if (dependent !== undefined) refusedKeys.add(entityKey(dependent));
          }
          tookDown(refused);
          retries.forget(id);
          revokedSinceSent.delete(id);
          if (result.kind === 'ack') {
            confirmedAt.set(id, nextMoment());
            acknowledged();
          } else transitioned();
        },
        changed: { entities: entitiesOf([id, ...refused.keys()]), tables: [] },
      };
    });
    return refusedKeys;
  }

  // The server's row that `it`, a write in the log, is listed with as a conflict.
  function listedRow(it: Intent<Partial<V>>): BaseRow<V> | undefined {
    if (it.status !== 'rejected') return undefined;
    const conflict = state.conflicts.find((own) => own.intentId === it.id);
    return conflict && { revision: conflict.serverRevision, value: conflict.serverValue };
  }

  // The bookkeeping of writes whose rows now say `rejected`, since they need a row that was never made.
  function tookDown(refused: RefusedWrites<V>): void {
    for (const [id, row] of refused) {
      if (supersededByUnpersisted.has(id)) refusedWhileSuperseded.set(id, row);
      // It may have been sent before its parent was made.
      retries.forget(id);
      const it = state.get(id);
      if (it?.op === 'create') markUnmade(entityKey(it));
    }
  }

  // The create `insert` was not stored, so its row is never made unless it is created again: refuses the writes
  // among `under`, which need that row, as for a create the server refused. The log takes it at once, so that no
  // flush sends them; the rows of those already stored follow in a step of their own.
  function refuseUnderUnstored(
    insert: Intent<Partial<V>>,
    under: ReadonlyArray<Intent<Partial<V>>>
  ): void {
    const key = entityKey(insert);
    // Another create of the row is left, which they wait for instead.
    if (state.of(key).intents.some(isUnackedInsert)) return;
    markUnmade(key);
    const waiting = under.flatMap(({ id }) => state.get(id) ?? []).filter(isWaiting);
    const refused = refusalsUnder(state.log, insert, waiting);
    if (refused.size === 0) return;
    state.log = refuse(state.log, refused);
    tookDown(refused);
    // The others are stored as refused by their own inserts (see `emit`).
    const stored = new Map([...refused].filter(([id]) => !unpersisted.has(id)));
    if (stored.size === 0) return;
    void commit('emit', () => ({
      store: () => persistence.write(refusalChanges(stored)),
      apply() {},
      changed: { entities: entitiesOf([...stored.keys()]), tables: [] },
    })).catch((error: unknown) => options.onFlushError?.(error));
  }

  // Has `namesProject` judge the answer to every write the server has been sent and not answered.
  function judgeAnswers(namesProject: RevokedWrites['namesProject']): void {
    for (const it of state.log.intents) {
      if (!awaitsAnswer(it)) continue;
      revokedSinceSent.set(it.id, [...(revokedSinceSent.get(it.id) ?? []), namesProject]);
    }
  }

  // Turns the conflicts that no row in the store has yet into refusals when their server's row names a revoked
  // project: the revocation found only the stored ones. As `settle` does with an answer that comes after it.
  function refuseUnstored(namesProject: RevokedWrites['namesProject']): void {
    for (const id of unpersisted.keys()) {
      const it = state.get(id);
      if (it === undefined) continue;
      const row = refusedWhileSuperseded.get(id);
      if (row !== undefined && namesProject(row.value, it.entityTable)) {
        refusedWhileSuperseded.set(id, undefined);
      }
      const conflict = state.conflicts.find((own) => own.intentId === id);
      if (conflict === undefined || !namesProject(conflict.serverValue, it.entityTable)) continue;
      state.log = {
        ...state.log,
        conflicts: withoutIntents(state.conflicts, new Set([id])),
        rejects: [...state.rejects, rejectOf(it)],
      };
    }
  }

  // Drops from memory what a revocation has deleted from the store.
  function dropRevoked({
    entities,
    incomplete: tables,
    intents,
    namesProject,
  }: RevokedWrites): void {
    const entityKeys = new Set(entities.map(({ id, table }) => rowKey(table, id)));
    const intentKeys = new Set(intents.map(idKey));
    const base = writableBase();
    for (const key of entityKeys) {
      base.delete(key);
      deletedWhileUnanswered.delete(key);
      heldWrites.delete(key);
      unmade.delete(key);
    }
    state.log = {
      base,
      intents: state.log.intents,
      conflicts: state.conflicts,
      rejects: state.rejects,
    };
    const dropped = state.log.intents
      .filter((it) => entityKeys.has(entityKey(it)) || intentKeys.has(idKey(it.id)))
      .map((it) => it.id);
    dropIntents(dropped);
    refuseUnstored(namesProject);
    judgeAnswers(namesProject);
    for (const table of tables) incomplete.add(table);
  }

  // Deletes the row of a listed write, then drops it from memory. A second call for the id joins the
  // first. If the delete fails nothing was dropped, so the call can be made again. The writes that need the
  // row of a dropped create are refused with it. The last unanswered write of an entity the feed deleted
  // takes the confirmed ones with it, since no flush may follow.
  function dismiss(id: IntentId): Promise<void> {
    const underWay = dismissals.get(id);
    if (underWay !== undefined) return underWay;
    const dismissed = commit('dismiss', () => {
      const it = state.get(id);
      if (it === undefined) return undefined; // revoked while this waited
      const ids = [id];
      const refused = dependentsOfDropped(it);
      const settled = new Set([id, ...refused.keys()]);
      const entities = entitiesOf([...settled]);
      for (const { id: entityId, table } of entities) {
        const key = rowKey(table, entityId);
        if (!deletedWhileUnanswered.has(key) || isUnanswered(key, settled)) continue;
        for (const own of state.of(key).intents) {
          if (own.status === 'confirmed' && isOfDeletedRow(own)) ids.push(own.id);
        }
      }
      return {
        store: () => persistence.write([...refusalChanges(refused), { op: 'remove', ids }]),
        apply() {
          // With those made since: their own inserts, behind this step, store them as refused.
          state.log = refuse(state.log, dependentsOfDropped(it));
          tookDown(refused);
          // A dropped create may have made its row, which is then at revision 1.
          if (it.op === 'create' && !unmade.has(entityKey(it))) markUnmade(entityKey(it), 1);
          dropCollected(ids);
          forgetAnsweredDeletes();
        },
        changed: { entities, tables: [] },
      };
    }).finally(() => {
      dismissals.delete(id);
    });
    dismissals.set(id, dismissed);
    return dismissed;
  }

  // True iff `id`, claimed by a flush, has left the log while that flush awaited: only a revocation
  // removes a `pending` intent, so its server's answer is dropped.
  function revokedWhilePending(id: IntentId): boolean {
    return state.get(id) === undefined;
  }

  // True iff an earlier write to `it`'s entity is still queued: one a flush skipped (waiting out a
  // `retry` delay, surfaced as unanswered, still persisting) or one whose submit failed. It goes
  // first, so a later write to an entity never overtakes an earlier one. An insert overtakes the updates that
  // need its row (`awaitsInsert`), but none that was sent.
  function awaitsEarlierWrite(own: IntentLog<V>, it: Intent<Partial<V>>): boolean {
    for (const prior of own.intents) {
      if (prior.id === it.id) return false;
      if (prior.status !== 'queued') continue;
      if (prior.op === 'create' || awaitsAnswer(prior) || !isUnackedInsert(it)) return true;
    }
    return false;
  }

  // An earlier write to the entity of `id` that an emit still being stored has replaced. If that emit fails, the
  // write is queued again and goes first.
  function replacedBefore(id: IntentId): IntentId | undefined {
    const it = state.get(id);
    if (it === undefined || supersededByUnpersisted.size === 0) return undefined;
    const { intents } = state.of(entityKey(it));
    return intents
      .slice(0, intents.indexOf(it))
      .find((prior) => supersededByUnpersisted.has(prior.id))?.id;
  }

  // The entity whose unsettled write `it` waits for, by `rowKey`; undefined when it can be sent. It
  // waits behind its entity's unacknowledged insert, which would make it PATCH a row the server does
  // not have yet, behind another write to its entity still on the wire, which would make whichever
  // lands second 409 against this client's own write, and behind an earlier write to its entity still
  // queued. It also waits behind the unacknowledged insert of the parent it names, whichever of the two
  // was made first, since the server would refuse it for a parent it does not have.
  function heldBehind(it: Intent<Partial<V>>): string | undefined {
    const key = entityKey(it);
    const own = state.of(key);
    if (awaitsInsert(own, it.id) || awaitsInFlight(own, it.id) || awaitsEarlierWrite(own, it)) {
      return key;
    }
    const parentKey = parentOf(it);
    if (parentKey === undefined || parentKey === key) return undefined;
    return state.of(parentKey).intents.some(isUnackedInsert) ? parentKey : undefined;
  }

  // The last failed attempt at each write whose flush has not ended.
  const lastFailed = new Map<IntentId, FailedAttempt<V>>();
  function failed(round: Round<V>, attempt: FailedAttempt<V>): void {
    round.failed.push(attempt);
    lastFailed.set(attempt.it.id, attempt);
  }

  // Settles a failed attempt once its flush, `ended`, is over, by the flush rules above `flush`.
  // An intent that left the queue meanwhile (an overlapping flush claimed it, a revocation dropped it)
  // is left alone. So is one that an overlapping flush has made another attempt at since, which decides.
  function endFailedAttempt(attempt: FailedAttempt<V>, ended: FailedRound): void {
    const { id } = attempt.it;
    if (lastFailed.get(id) !== attempt) return;
    lastFailed.delete(id);
    if (state.get(id)?.status !== 'queued' || claimed.has(id)) return;
    if (retries.fail(attempt, ended)) syncStateChanged();
  }

  // Schedules one flush for when the next listed retry is due, or for the end of the pause, unless one
  // is scheduled for then or sooner. That flush schedules the next, so the queue has one timer however
  // many of its writes wait. A listed write that waits out no delay, since its submit threw or a flush
  // failed before it was sent, gets the default one; any flush before then sends it.
  function scheduleFlush(at: number): void {
    let next = Number.POSITIVE_INFINITY;
    if (pausedUntil > at) next = pausedUntil;
    else {
      for (const { intentId } of retries.retrying()) {
        if (state.get(intentId)?.status !== 'queued' || claimed.has(intentId)) continue; // on its way
        const due = retries.dueAt(intentId);
        next = Math.min(next, due > at ? due : at + DEFAULT_RETRY_AFTER_MS);
      }
    }
    if (next === Number.POSITIVE_INFINITY || (armedFor !== undefined && armedFor <= next)) return;
    armedFor = next;
    scheduleRetry(() => {
      if (armedFor !== next) return; // an earlier one was scheduled since, and took its place
      armedFor = undefined;
      wokenAt = next;
      // Nobody awaits this flush, so its failure (`flush()` itself threw, e.g. persistence I/O, not
      // a submit failure: those are caught in `flush`) goes to `onFlushError`. The intent is queued
      // in memory and replayable,
      // so the next flush still sends it.
      void flush().catch((error: unknown) => options.onFlushError?.(error));
    }, next - at);
  }

  // The flush rules. A flush sends, counts, holds and schedules by these alone.
  //  1. Order. It sends queued writes one at a time in log order, and a write only once nothing holds
  //     it (`heldBehind`): an earlier write to its entity, or the create of its parent. The flush that
  //     settles a write sends those that were held behind it, or behind a write refused with it. A refused
  //     create refuses every write that needs its row, in the same atomic write.
  //  2. Outcome. A final verdict (ack, reject, conflict) settles the write. A `retry` verdict or a
  //     throw is a failed attempt: the write is queued again, marked sent, and the flush goes on. A
  //     submit without an answer at the deadline is a throw. A flush makes one attempt at a write, and one
  //     more after a throw when the application called `flush` during the attempt: that call passed the
  //     write by, and nothing else would send it.
  //  3. Rate limit. A `rateLimited` verdict ends the flush, and no flush sends until its delay is over, also
  //     a write it has already claimed.
  //  4. Count. A failed attempt counts towards the cap if its flush got a final verdict on another write.
  //     After a `retry` verdict without `rateLimited`, one that any flush got since the attempt before
  //     will do (`onFailed`). Without a verdict it cannot tell a write that never works from a server or a
  //     connection that is down, and an outage must not stop writes. At the cap the write is surfaced and
  //     not sent.
  //  5. Schedule. After a `retry` verdict the write waits out its delay. Delays count from the end of
  //     the flush, which is also when attempts are counted, and share one timer. A throw that counts is
  //     tried again after a default delay, or by any flush before that. So every write on
  //     `listRetrying` has a flush coming. A throw that does not count takes its write off that list
  //     and starts no timer: the application flushes when the connection returns.
  async function flush(): Promise<void> {
    // Let every emit already under way finish persisting first, so `void emit(); flush()`
    // still sends the write, and one whose persistence fails has been rolled back, not sent.
    await tail;
    const round: Round<V> = {
      attempted: new Set(),
      decided: false,
      failed: [],
      pauseMs: undefined,
    };
    try {
      await sendQueued(round);
    } finally {
      const at = now();
      const ended = { at, cap: retryAttemptCap, decided: round.decided, decisions };
      for (const attempt of round.failed) endFailedAttempt(attempt, ended);
      if (untoldAcks > 0) syncStateChanged();
      if (round.pauseMs !== undefined) pausedUntil = Math.max(pausedUntil, at + round.pauseMs);
      scheduleFlush(at);
    }
    await collectGarbage();
  }

  // Hands `it` to the port, and rejects when the port has not answered by the deadline: a request can
  // hang for as long as the browser allows, and the queue would wait with it. Also rejects when the port
  // resolves without a verdict: the server may have applied the write, so it is sent again.
  async function submitInTime(it: Intent<Partial<V>>): Promise<ServerResult<V>> {
    const { promise: expired, reject } = Promise.withResolvers<never>();
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const error = new DOMException(`no answer within ${submitTimeoutMs} ms`, 'TimeoutError');
      reject(error);
      controller.abort(error);
    }, submitTimeoutMs);
    try {
      const answer = await Promise.race([submitPort.submit(it, controller.signal), expired]);
      if (!isVerdict(answer)) {
        throw new TypeError(
          '[store] the submit port resolved without a verdict: resolve with an ack, a conflict, a reject or a retry'
        );
      }
      return answer;
    } finally {
      clearTimeout(timer);
    }
  }

  // Sends every queued write that may be sent now, one after the other, and records in `round` what
  // the end of the flush needs.
  async function sendQueued(round: Round<V>): Promise<void> {
    // The loop also visits writes pushed onto `work` at its end, once the in-flight write they were
    // held behind settles in this flush.
    const work = state.log.intents.filter((it) => it.status === 'queued').map((it) => it.id);
    for (const id of work) {
      // Re-read the intent from the current log and claim it only if it is still queued. `work` is
      // snapshotted once, up front, but every iteration awaits, so by the time this one is reached
      // an overlapping flush may already have claimed, submitted, and settled it. Two flushes do
      // overlap in production: `flush()` is public API and several call sites do not await it, and
      // the retry auto-replay below fires a `void flush()` from a timer that knows nothing about a
      // flush already in flight. Without this check the stale entry would be re-submitted: a
      // duplicate write to the server and a `pending` row for an already-settled intent.
      //
      // The claim below is atomic: the intent goes into `claimed` before the first await, so no other
      // flush takes it. It says `pending` only once its row does.
      //
      // Narrower than an in-flight latch on `flush()` on purpose: a latch that made the second
      // caller return early would change what `await flush()` promises a caller (it would resolve
      // before the queue is drained) and would silently drop the retry auto-replay whenever a flush
      // happened to be in flight, in exactly the load-shed regime that path exists to serve.
      // Skipping a claimed intent leaves it owned by the flush that claimed it, and an intent that
      // is not claimed is still flushed by whichever call reaches it first.
      const it = state.get(id);
      if (it === undefined || it.status !== 'queued' || claimed.has(it.id)) continue;
      // An overlapping flush can have held a write that this one reaches by itself too.
      if (round.attempted.has(it.id)) continue;
      if (round.pauseMs !== undefined || pausedUntil > now()) break;
      // Its emit is still persisting it: an emit that started after the wait above. It stays
      // queued for the next flush, so a failed insert never leaves a sent write behind.
      if (unpersisted.has(it.id)) continue;
      // Waiting out a `retry` verdict's delay, or surfaced as unanswered until the user chooses: not
      // sent by this flush, and the later writes to its entity are held behind it below.
      if (retries.dueAt(it.id) > now()) continue;
      const replaced = replacedBefore(it.id);
      if (replaced !== undefined) {
        const replacing = supersededByUnpersisted.get(replaced);
        await (replacing && unpersisted.get(replacing)?.catch(() => {})); // its caller hears of it
        work.push(replaced, it.id);
        continue;
      }
      // Held behind another write (see `heldBehind`). It stays queued; the flush that settles the write
      // it waits for sends it next (see the end of this loop), rebased by `applyServerResult` if
      // that write produced a later revision.
      const holder = heldBehind(it);
      if (holder !== undefined) {
        const held = heldWrites.get(holder);
        if (held === undefined) heldWrites.set(holder, new Set([it.id]));
        else held.add(it.id);
        continue;
      }
      const key = entityKey(it);
      // Snapshot the revocation generation alongside the claim, so every await below can ask "was this
      // workspace revoked while I was parked?". Abandoning the whole batch rather than just this
      // intent is correct, not merely convenient: revocation emptied the log, so every remaining entry
      // in this stale snapshot is gone too.
      const generation = revocationGeneration;
      const sentBefore = awaitsAnswer(it);
      const askedBefore = flushesAsked;
      round.attempted.add(it.id);
      claimed.add(it.id);
      state.update(key, (log) => claim(log, it.id));
      const unclaim = (): void => {
        claimed.delete(it.id);
        if (!sentBefore) state.update(key, (log) => release(log, it.id));
      };
      // If its row cannot be written the port never saw it, so the next flush takes it again and a
      // later write may supersede it. The caller sees the failure.
      await commit(
        'claim',
        () => {
          // A step ahead of this one may have refused the write with its parent or revoked it, and since
          // the flush took it a create it has to wait for may have been made.
          if (state.get(it.id)?.status !== 'queued' || heldBehind(it) !== undefined) {
            unclaim();
            return undefined;
          }
          return {
            store: () =>
              persistence.write([{ op: 'update', ids: [it.id], set: { status: 'pending' } }]),
            apply() {
              claimed.delete(it.id);
              retries.sent(it.id);
              state.update(key, (log) => submit(log, it.id));
              sampleQueued();
            },
            changed: { entities: [entityOf(it)], tables: [] },
          };
        },
        unclaim
      );
      if (revocationGeneration !== generation) return;
      if (state.get(it.id)?.status !== 'pending') {
        // Not claimed after all: the loop looks at it again as the log has it now.
        round.attempted.delete(it.id);
        work.push(it.id);
        continue;
      }
      if (pausedUntil > now()) {
        // The server limited the rate of every write while the claim was stored. This one goes back unsent; its
        // row stays `pending`, which an overlay shows the same way.
        state.update(key, (log) => {
          const queued = requeue(log, it.id);
          return sentBefore ? queued : release(queued, it.id);
        });
        returned(it);
        break;
      }
      let result;
      try {
        result = await inSpan('submit', 'sync', intentTraces.get(it.id), () => submitInTime(it));
      } catch (error) {
        // Revoked while the transport failed: the intent left the store and memory with the
        // workspace, so there is nothing to requeue or report.
        if (revocationGeneration !== generation) return;
        // Its project was revoked: its row is gone too, so it is not queued again or reported.
        if (revokedWhilePending(it.id)) continue;
        // Transport failure: no verdict, so it is not rejected, but the server may have applied
        // the write before the response was lost. Revert pending to queued in memory, marked sent
        // so that no later write supersedes it and a later flush replays it by `intent_id`. Its row
        // stays `pending`, which an overlay shows the same way.
        // This flush goes on with the other entities' writes: the later writes to this entity stay
        // held behind it (`awaitsEarlierWrite`). Whether it counts as a failed attempt is decided
        // once the flush knows whether the server decided another write.
        state.update(key, (log) => requeue(log, it.id));
        requeued(it);
        // Reported, not swallowed: the coordinator cannot tell offline from a port that
        // throws for this intent every time, so it hands the adopter the error to tell apart.
        failed(round, { it, rateLimited: false, retryAfterMs: undefined });
        try {
          options.onSubmitError?.(it.id, error);
        } catch (failure) {
          console.error('[store] onSubmitError failed:', failure);
        }
        if (flushesAsked !== askedBefore) {
          round.attempted.delete(it.id);
          work.push(it.id);
        }
        continue;
      }
      // The verdict arrived for a workspace that was revoked while it was on the wire. Applying it
      // would write the revoked workspace's `change` back into `retrying` (public read model) or a
      // row into a table just cleared by column. The server's answer is simply moot.
      if (revocationGeneration !== generation) return;
      if (result.kind !== 'retry') {
        round.decided = true;
        decisions += 1;
      } else if (result.rateLimited) {
        round.pauseMs = timerDelay(result.retryAfterMs);
        // From now on, for the other flushes. The end of this one counts the delay anew.
        pausedUntil = Math.max(pausedUntil, now() + round.pauseMs);
      }
      if (revokedWhilePending(it.id)) continue;

      if (result.kind === 'retry') {
        // Load shed: not a rejection. `applyServerResult` reverts pending to queued, marked sent,
        // preserving the optimistic overlay exactly like the transport-failure path above, whose
        // row stays `pending` the same way. It waits out the delay, and unless the server limits
        // the rate of every write the flush goes on with the other entities' writes.
        state.update(key, (log) => applyServerResult(log, it.id, result));
        requeued(it);
        retries.verdict(it.id);
        failed(round, {
          it,
          rateLimited: result.rateLimited === true,
          retryAfterMs: timerDelay(result.retryAfterMs),
        });
        continue;
      }

      let refusedKeys;
      try {
        refusedKeys = await settle(it.id, result);
      } catch (error) {
        // The row still says `pending`: queue the intent again as after a lost response, so the next
        // flush replays it by its id, ahead of the later writes to its entity. Rethrown, so the
        // caller sees the persistence failure.
        state.update(key, (log) => requeue(log, it.id));
        requeued(it);
        throw error;
      }
      if (revocationGeneration !== generation) return;
      // Writes held behind this one or behind one refused with it, by this flush or an overlapping one: send
      // them now, those of an entity in log order, rather than leaving them for a flush nobody may call.
      for (const settledKey of new Set([key, ...refusedKeys])) {
        const released = heldWrites.get(settledKey);
        heldWrites.delete(settledKey);
        if (released !== undefined) work.push(...released);
      }
    }
  }

  const coordinator: WritePathCoordinator<V, Table> = {
    snapshot() {
      // The caller may keep this log, so the next sync must not write into its base map.
      ownedBase = undefined;
      return state.log;
    },

    project(entityTable, entityId) {
      const id = idOf(entityTable, entityId);
      return project(state.of(rowKey(entityTable, id)), entityTable, id);
    },

    hasConflict() {
      return state.conflicts.length > 0;
    },

    hasReject() {
      return state.rejects.length > 0 || retries.unanswered().length > 0;
    },

    hasRetrying() {
      return retries.retryingCount > 0;
    },

    listConflicts() {
      return state.conflicts;
    },

    listRejects() {
      const unanswered = retries.unanswered();
      if (listedRejects?.refused !== state.rejects || listedRejects.unanswered !== unanswered) {
        listedRejects = {
          refused: state.rejects,
          unanswered,
          list: [
            ...state.rejects.map((reject) => ({ ...reject, reason: 'refused' as const })),
            ...unanswered,
          ],
        };
      }
      return listedRejects.list;
    },

    listRetrying() {
      return retries.retrying();
    },

    async clearConflict(intentId) {
      // An unknown or already resolved id issues no DELETE.
      if (state.conflicts.some((it) => it.intentId === intentId)) await dismiss(intentId);
    },

    async acknowledgeReject(intentId) {
      if (state.rejects.some((it) => it.intentId === intentId)) await dismiss(intentId);
    },

    retryUnanswered(intentId) {
      // Being discarded: sending it now could apply a write the user has just dropped.
      if (dismissals.has(intentId)) return;
      if (!retries.isUnanswered(intentId)) return;
      retries.forget(intentId);
      syncStateChanged();
    },

    syncState() {
      const { pending, queued } = state.unanswered();
      return {
        conflicts: coordinator.listConflicts(),
        pending: pending + queued,
        rejects: coordinator.listRejects(),
        retrying: coordinator.listRetrying(),
      };
    },

    subscribeSyncState(listener) {
      if (syncStateListeners.size === 0) toldSyncState = coordinator.syncState();
      syncStateListeners.add(listener);
      return () => {
        syncStateListeners.delete(listener);
        if (syncStateListeners.size === 0) toldSyncState = undefined;
      };
    },

    async discardUnanswered(intentId) {
      // It stays unanswered until its row is gone, which keeps every flush from sending it.
      if (retries.isUnanswered(intentId)) await dismiss(intentId);
    },

    async emit(spec) {
      if (!Object.hasOwn(entities, spec.entityTable)) throw unknownTable(spec.entityTable);
      if (!isSemanticAuditLabel(spec.auditLabel)) {
        throw new Error(
          `intent for ${spec.entityId} has a non-semantic auditLabel: "${spec.auditLabel}"`
        );
      }
      // The same id again before the first emit of it is stored: not stored yet, so not a no-op.
      const persisting = unpersisted.get(spec.id);
      if (persisting !== undefined) return persisting;
      // An id already in the log is that intent again (an application that repeats an emit it got no
      // answer to), not a new write: appending it would duplicate the
      // row, and a failed insert would roll back the original.
      if (state.get(spec.id) !== undefined || collected.has(spec.id)) return;
      // Before the log changes, so a refused change leaves nothing behind.
      const change = jsonChange(spec.entityId, spec.change);
      // The prior not-yet-submitted writes to the entity that this one supersedes, persisted with
      // its insert so the stored log matches the in-memory transition. `supersededBy` is the same
      // predicate `appendIntent` applies below, so the two cannot drift.
      const entityId = idOf(spec.entityTable, spec.entityId);
      const key = rowKey(spec.entityTable, entityId);
      if (
        spec.op === 'create' &&
        isAncestor(key, parentOf({ change, entityTable: spec.entityTable }))
      ) {
        throw new Error(
          `the create of ${spec.entityId} names a parent whose own create waits for it: neither could be sent`
        );
      }
      const write = { ...spec, change, entityId };
      const refusal = refusalOf(key, write);
      const isChoice = answersConflict(key, write);
      const superseded =
        refusal === undefined ? [...supersededBy(state.of(key), key, spec.op, change)] : [];
      // `appendIntent` sees this entity's writes alone, so it is given a `createdAt` above all the others'.
      const createdAt = Math.max(spec.createdAt, state.newestAt() + 1);
      state.update(key, (log) =>
        refusal === undefined
          ? appendIntent<V>(log, { ...write, createdAt })
          : appendRefused<V>(log, { ...write, createdAt }, refusal.row)
      );
      // Captured here, in the same synchronous turn as `appendIntent`: an `emit` that appends while
      // this one's persistence is parked must not change which intent this call inserts.
      const created = state.get(spec.id);
      if (created === undefined) return;
      // Read here, at enqueue: the persist (behind earlier emits' writes) and the submit (at the
      // next flush that reaches it) report their wait from this instant.
      const queued: IntentTrace | undefined =
        tracing === null ? undefined : { trace: spec.trace, queuedAt: spanClock(tracing) };
      if (queued !== undefined) intentTraces.set(created.id, queued);
      // A superseded intent never reaches `flush`'s settle path, so its trace goes here. It has no
      // retry bookkeeping to drop: only a write the port was handed counts failed attempts, and
      // such a write stays marked sent while queued, so `supersededBy` never selects it.
      for (const id of superseded) {
        intentTraces.delete(id);
        supersededByUnpersisted.set(id, created.id);
      }
      replacements.set(created.id, superseded);
      const settled = (): void => {
        unpersisted.delete(created.id);
        replacements.delete(created.id);
        for (const id of superseded) {
          if (supersededByUnpersisted.get(id) === created.id) {
            supersededByUnpersisted.delete(id);
            refusedWhileSuperseded.delete(id);
          }
        }
      };
      // In emit order: a write that supersedes one whose insert is still waiting would otherwise mark
      // a row that does not exist yet, and the overlay would go on showing the superseded write.
      const persisted = commit(
        'emit',
        () => {
          // As the log holds it now: an answer stored while this waited may have rebased or refused
          // it. A write superseded meanwhile is stored `queued`, or `rejected` when it was refused since:
          // the emit that replaced it is behind this one, and gives it up when it is stored itself.
          const current = state.get(created.id);
          if (current === undefined) {
            settled(); // revoked while it waited
            return undefined;
          }
          const isTakenDown = refusedWhileSuperseded.has(current.id);
          const conflict = isTakenDown
            ? refusedWhileSuperseded.get(current.id)
            : listedRow(current);
          const status = isTakenDown ? 'rejected' : 'queued';
          const again = state.of(key).intents.filter((it) => unstored.has(it.id));
          const changes: IntentChange<V>[] = [
            ...again.map((intent) => ({ op: 'insert' as const, intent })),
            {
              op: 'insert',
              intent: current.status === 'superseded' ? { ...current, status } : current,
              ...(conflict !== undefined && {
                conflict: { revision: conflict.revision, value: conflict.value },
              }),
            },
          ];
          // In one write with the insert, so the replaced writes stay stored until it is.
          if (superseded.length > 0) {
            changes.push({ op: 'update', ids: superseded, set: { status: 'superseded' } });
          }
          return {
            // The span opens at the write's turn, so its `queuedMs` is the wait behind the steps
            // ahead of it.
            store: () => inSpan('persist', 'intent', queued, () => persistence.write(changes)),
            apply() {
              for (const it of again) unstored.delete(it.id);
              if (created.op === 'create') {
                if (state.get(created.id)?.status === 'rejected') markUnmade(key);
                else unmade.delete(key);
              } else if (isChoice && unmade.has(key)) unmade.set(key, 0);
              settled();
            },
            changed: { entities: [entityOf(created)], tables: [], write: created.id },
          };
        },
        () => {
          // The caller is told this save failed, so it must not still be sent: drop the intent and
          // put back the writes it superseded. In memory only: the failed write changed no row, so
          // theirs still say `queued`, or `rejected` when the create they waited for was refused
          // meanwhile.
          const { intents } = state.of(key);
          const later = intents.slice(intents.findIndex((it) => it.id === created.id) + 1);
          // Refused or replaced meanwhile, it has nothing waiting for it. Read while the log still has it.
          const insert = state.get(created.id);
          const under =
            insert !== undefined && isUnackedInsert(insert)
              ? insertDependents(state.log, insert, parentOf)
              : undefined;
          const restored = new Set(superseded);
          state.log = rollbackEmit(state.log, created.id, restored, refusedWhileSuperseded);
          // One that a write made since replaces as well does not come back: that write's own insert, which
          // is behind this one on the chain, gives it up instead.
          for (const { change: over, id: by, op, status } of later) {
            const givenUp = replacements.get(by);
            if (givenUp === undefined || status === 'rejected') continue;
            const log = state.of(key);
            const before = log.intents.slice(
              0,
              log.intents.findIndex((it) => it.id === by)
            );
            const ids = supersededBy({ ...log, intents: before }, key, op, over).filter((id) =>
              restored.has(id)
            );
            givenUp.push(...ids);
            for (const id of ids) supersededByUnpersisted.set(id, by);
            state.update(key, (it) => supersede(it, new Set(ids)));
          }
          // The writes this emit was to store again: with no other emit to do it, only the log has them.
          if (!isUnanswered(key)) {
            const { intents: left } = state.of(key);
            dropIntents(left.filter((it) => unstored.has(it.id)).map((it) => it.id));
          }
          intentTraces.delete(created.id);
          settled();
          if (insert !== undefined && under !== undefined) refuseUnderUnstored(insert, under);
          transitioned();
          returned(created);
        }
      );
      // Before anything can observe the new intent, so an emit made from there joins this one.
      unpersisted.set(created.id, persisted);
      transitioned();
      await persisted;
    },

    flush() {
      flushesAsked += 1;
      return flush();
    },

    async applySync(entityTable, entityId, value, revision) {
      await applySyncBatch([{ entityId, entityTable, value, revision }]);
    },

    applySyncBatch,

    collectGarbage,
  };
  const own: CoordinatorInternals<V> = {
    applySynced,
    confirmedWithoutRow,
    discard: (purge, kept = new Set()) =>
      commit('discard', () => ({
        store: purge,
        apply() {
          dropLog(kept);
          revocations += 1;
        },
        changed: { entities: [], tables: 'all' },
      })),
    revoke(purge) {
      let revoked!: RevokedWrites; // `commit` rejects when `purge` does
      return commit('revoke', () => ({
        async store() {
          // `purge` reads from the store which writes are of the project.
          const again = [...unstored].flatMap((id) => state.get(id) ?? []);
          if (again.length > 0) {
            await persistence.write(again.map((intent) => ({ op: 'insert', intent })));
            for (const { id } of again) unstored.delete(id);
          }
          revoked = await purge();
        },
        apply() {
          dropRevoked(revoked);
          revocations += 1;
        },
        // A project has rows in link tables too, which are no entities.
        get changed() {
          return { entities: revoked.entities, tables: 'all' } as const;
        },
      }));
    },
    onCommit(listener) {
      commitListener = listener;
    },
    onRequeue(listener) {
      requeueListener = listener;
    },
    revocations: () => revocations,
    storeRows: (store, since, into) =>
      commit(into === undefined ? 'stage' : 'sync', () => {
        refuseRevoked(since);
        if (into?.isReset === false) refuseIncomplete(into.table);
        return {
          store,
          apply() {
            if (into?.isReset === true) incomplete.delete(into.table);
          },
          changed: { entities: [], tables: into === undefined ? [] : [into.table] },
        };
      }),
    workspaceId,
  };
  internals.set(coordinator, own);
  sampleQueued();
  return coordinator;
}

/**
 * The parts of `coordinator` the package keeps to itself. Undefined for an object
 * `createWritePathCoordinator` did not build, such as a test double of `applySyncBatch`.
 */
export function findInternals<V extends object>(
  coordinator: Pick<WritePathCoordinator<V>, 'applySyncBatch'>
): CoordinatorInternals<V> | undefined {
  return internals.get(coordinator);
}

/**
 * {@link findInternals} for a caller that deletes the store's rows. Throws for an object
 * `createWritePathCoordinator` did not build, whose log would silently outlive the deletion.
 */
export function internalsOf<V extends object>(
  coordinator: Pick<WritePathCoordinator<V>, 'applySyncBatch'>
): CoordinatorInternals<V> {
  const found = findInternals(coordinator);
  if (found === undefined) {
    throw new TypeError('[store] not a coordinator of createWritePathCoordinator');
  }
  return found;
}

/**
 * A server's delay as the coordinator waits it out. One that no timer can wait is the default instead: below
 * 1 ms, for a `Retry-After` in the past, it would send without a pause; and one above
 * {@link MAX_TIMER_MS}, or that the adapter could not read (`NaN`), says nothing of when to send again.
 */
function timerDelay(retryAfterMs: number): number {
  return retryAfterMs >= 1 && retryAfterMs <= MAX_TIMER_MS ? retryAfterMs : DEFAULT_RETRY_AFTER_MS;
}

const VERDICTS: Readonly<Record<ServerResult<object>['kind'], true>> = {
  ack: true,
  conflict: true,
  reject: true,
  retry: true,
};
/** Whether a submit port resolved with a {@link ServerResult}: one without types may forget to return it. */
function isVerdict(answer: unknown): boolean {
  return (
    typeof answer === 'object' &&
    answer !== null &&
    'kind' in answer &&
    typeof answer.kind === 'string' &&
    Object.hasOwn(VERDICTS, answer.kind)
  );
}

/** What one flush has done and learned from the server. */
interface Round<V extends object> {
  /** The writes it has sent, or was about to. */
  readonly attempted: Set<IntentId>;
  /** Whether the server gave a final verdict, an ack, a reject or a conflict, on any write. */
  decided: boolean;
  readonly failed: Array<FailedAttempt<V>>;
  /** The delay of the `rateLimited` verdict that ended it. */
  pauseMs: number | undefined;
}

/** The entity a write or a synced row is of. */
function entityOf(it: {
  readonly entityId: EntityId;
  readonly entityTable: string;
}): RevokedEntity {
  return { id: it.entityId, table: it.entityTable };
}

/** `notices` without those of the intents `ids`; the same array when it has none. */
function withoutIntents<T extends { readonly intentId: IntentId }>(
  notices: ReadonlyArray<T>,
  ids: ReadonlySet<IntentId>
): ReadonlyArray<T> {
  return notices.some((it) => ids.has(it.intentId))
    ? notices.filter((it) => !ids.has(it.intentId))
    : notices;
}

// Whether two sync states list the same writes. A listed write's fields never change while it stays
// listed, except a retried write's `attempt`, so ids, reasons and attempts are enough. A list that did
// not change is the same array.
function sameSyncState<V>(a: SyncState<V>, b: SyncState<V>): boolean {
  return (
    a.pending === b.pending &&
    (a.conflicts === b.conflicts ||
      (a.conflicts.length === b.conflicts.length &&
        a.conflicts.every((it, i) => it.intentId === b.conflicts[i]?.intentId))) &&
    (a.rejects === b.rejects ||
      (a.rejects.length === b.rejects.length &&
        a.rejects.every(
          (reject, i) =>
            reject.intentId === b.rejects[i]?.intentId && reject.reason === b.rejects[i]?.reason
        ))) &&
    (a.retrying === b.retrying ||
      (a.retrying.length === b.retrying.length &&
        a.retrying.every(
          (entry, i) =>
            entry.intentId === b.retrying[i]?.intentId && entry.attempt === b.retrying[i]?.attempt
        )))
  );
}
