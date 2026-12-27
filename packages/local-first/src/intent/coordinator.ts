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
import type { Intent } from '@statebloom/boundaries';
import { recordGauge, traced } from '@statebloom/observe';
import type { EvictedWrites } from '../evict.js';
import { idKey, rowKey } from '../id-key.js';
import { spanClock, spanOptions, traceParent, type TraceSettings } from '../trace.js';
import {
  acknowledgeReject,
  applyServerResult,
  awaitsAnswer,
  awaitsInFlight,
  awaitsInsert,
  BASELESS_REVISION,
  clearConflict,
  collectGarbage,
  createIntent,
  createLog,
  insertDependents,
  project,
  rebasedIds,
  requeue,
  submit,
  supersededBy,
  syncBaseInto,
  unsubmit,
  type BaseRow,
  type IntentConflict,
  type IntentLog,
  type IntentReject,
  type NewIntent,
  type ProjectedEntity,
  type ServerResult,
  type SyncBaseEntry,
} from './machine.js';
import type { EntityTables } from '../schema-loader.js';
import { jsonChange } from './json-change.js';
import { unknownTable, type IntentPersistence } from './store.js';

/** The API boundary: persist a submitted intent and report the server's verdict. */
export interface IntentSubmitPort<V extends object> {
  submit(intent: Intent<Partial<V>>): Promise<ServerResult<V>>;
}

/**
 * A calm-notice read model for an intent the coordinator is retrying after a failed attempt: a
 * `retry` verdict, or a submit that threw while the server answered other writes in the same flush.
 * The intent is not rejected: its optimistic overlay stays live and it stays queued. `attempt` counts
 * the failed attempts so far; once it reaches the coordinator's retry cap the intent leaves this list
 * for {@link WritePathCoordinator.listRejects}, as an `'unanswered'` {@link SurfacedReject}.
 */
export interface IntentRetrying<V> {
  readonly attempt: number;
  readonly auditLabel: string;
  readonly change: Partial<V>;
  readonly entityId: EntityId;
  readonly entityTable: string;
  readonly intentId: IntentId;
}

/**
 * Why a write is on {@link WritePathCoordinator.listRejects}:
 * - `'refused'`: the server refused it. Its intent is `rejected` and its overlay already reverted;
 *   `acknowledgeReject` clears the notice.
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
 * enough for a notice of the writes that did not go through and a one-line sync status.
 */
export interface SyncState<V> {
  /** The writes the server has not confirmed yet: `queued` or `pending` intents, unanswered ones included. */
  readonly pending: number;
  /** {@link WritePathCoordinator.listRejects}. */
  readonly rejects: ReadonlyArray<SurfacedReject<V>>;
  /** {@link WritePathCoordinator.listRetrying}. */
  readonly retrying: ReadonlyArray<IntentRetrying<V>>;
}

/**
 * How many failed attempts at one intent the coordinator makes before it surfaces the intent as
 * unanswered: `retry` verdicts, and submits that threw while the server answered other writes.
 */
export const DEFAULT_RETRY_ATTEMPT_CAP = 3;

/** The write path over one intent log. `Table` is the tables `emit` takes; without it, none. */
export interface WritePathCoordinator<V extends object, Table extends string = never> {
  /**
   * Durably acknowledge a surfaced plain reject (`reason` `'refused'`) and GC its rejected intent.
   * Idempotent. A no-op for an `'unanswered'` write, which only `discardUnanswered` removes, so an
   * application that acknowledges every notice once shown never drops a write the server has not seen.
   * The notice stays listed until its row is deleted: if that fails this rejects, and can be called
   * again. `resolveConflict` and `discardUnanswered` work the same way.
   */
  acknowledgeReject(intentId: IntentId): Promise<void>;
  /**
   * Sync-back: adopt the authoritative row and GC any confirmed intent (handoff), then collect the
   * log's other garbage as {@link gc} does. A row whose
   * `revision` is lower than the one already held for the entity is ignored, so delivery
   * need not be ordered per entity; a row at the same revision replaces the held one.
   */
  applySync(entityId: EntityId, value: V, revision: number): Promise<void>;
  /**
   * Sync-back for a whole batch: the same handoff as {@link applySync}, applied once for every
   * entry, but reconciling the base map in one pass instead of one per entry (see
   * `syncBaseBatch`'s doc comment in machine.ts for why that matters at volume). Prefer this over
   * looping `applySync` when reconciling more than one authoritative row from the same sync batch.
   * An entry older than the row held for its entity, in base or earlier in the batch, is ignored.
   * A delete entry drops the entity's base row, and when the batch ends with the entity deleted,
   * its confirmed intents are collected, in memory and durably (see `syncBaseBatch`). The intents
   * {@link gc} collects go in the same durable delete.
   *
   * An entity the batch leaves deleted while it still has writes the server has not answered
   * (`queued` or `pending`) is remembered, in memory only, until a row for it arrives or none of
   * those writes is left: a write of it the server then confirms is collected by the next
   * {@link gc}, as the delete would have collected it. A reload forgets it.
   */
  applySyncBatch(entries: ReadonlyArray<SyncBaseEntry<V>>): Promise<void>;
  /**
   * The user's choice to drop a write surfaced as `'unanswered'`: its intent leaves the log and the
   * durable `intents` table, so its optimistic overlay reverts to base, as for an acknowledged
   * reject, and the writes to its entity held behind it go to the next flush. Until the row is
   * deleted the write stays listed and unsent, and `retryUnanswered` leaves it alone. If the delete
   * fails this rejects with the write still listed, and can be called again. A no-op for any other
   * id. Nothing else discards an unanswered write.
   */
  discardUnanswered(intentId: IntentId): Promise<void>;
  /**
   * Command to intent: validate the entity's table and the audit label, append (queued), and
   * persist. A table that {@link CoordinatorOptions.entities} does not name rejects before anything
   * changes. The append is immediate; overlapping emits persist one at a time, in call order, each
   * writing exactly the intent it appended. The writes it supersedes are given up in the same
   * atomic write that stores it (`IntentPersistence.insert`), so whenever the store stops, one or
   * the other is there at the next boot. If persisting fails, the returned promise rejects and the
   * append is undone: the intent leaves the log (never sent) and the writes it superseded are
   * queued again. `flush` does not send an intent until its emit has persisted it. An intent whose
   * id is already in the log is ignored; while the first emit of that id is still persisting, a
   * second one settles as the first does, so a resolved `emit` always means the write is stored.
   *
   * The log and `intents` hold the same copy of `change`, the one JSON reads back: keys holding
   * `undefined` are dropped and `-0` is `0`, at any depth. A change holding a value JSON cannot
   * round-trip rejects before anything changes (see `jsonChange`).
   */
  emit(spec: NewIntent<V, Table>): Promise<void>;
  /**
   * Project eviction: drop everything this coordinator holds of what `evictProject` evicted: the
   * intents of its `entities`, with their surfaced conflicts and rejects, retry bookkeeping and
   * `base` rows, and the single `intents` it names. None of those writes is sent, overlays or is
   * listed after this, and a flush parked on a submit of one of them drops the server's answer and
   * goes on with the other writes. Their durable rows were deleted in `evictProject`'s transaction;
   * this deletes the rows of the dropped intents again, behind every durable write already under way,
   * so an insert that was still being written does not outlive the eviction, nor a conflict that was.
   *
   * A write of another entity that was sent before this and is answered after it with a conflict
   * whose row names the project is stored and listed as a plain reject, without that row. In memory
   * only: a write replayed after a reload is stored with the row its server answers.
   *
   * A UUID matches in any spelling Postgres reads (upper case, without hyphens, in braces), since a
   * uuid column returns another than the one emitted; any other id matches exactly. Idempotent.
   */
  evict(eviction: EvictedWrites): Promise<void>;
  /**
   * Stop serving `workspaceId`, for an `evict` request with `reason` `'teardown'` (a workspace switch,
   * an app dispose). The coordinator drops everything it holds in memory for it (every intent, every
   * surfaced conflict and reject, every `base` row), and a flush parked on a submit abandons its batch
   * when the submit settles, writing nothing more. Dropping `base` keeps the last-synced field values
   * (title, description, …) from lingering in memory. Idempotent.
   *
   * It deletes nothing from the store: access that was withdrawn is `revokeWorkspace`'s. The next boot
   * of this workspace rehydrates the log and sends the unsent writes. The rows that are not unsent
   * writes stay too: a confirmed write still overlays until sync brings its revision, a rejected one
   * is a notice the user has not cleared, and superseded and abandoned rows are deleted by that boot.
   * Every write the submit port was handed (on the wire, or queued again after a transport failure or
   * a `retry` verdict) keeps its `pending` row, and that boot sends it again by its intent id, which
   * the server answers as the same write. The intent quarantine is kept as well.
   *
   * A coordinator serves exactly one workspace (see {@link CoordinatorOptions.workspaceId}), so
   * eviction is a whole-log discard rather than a per-intent match. A per-intent predicate would
   * have to infer an intent's owning workspace from its `change` payload or from a sibling
   * create-intent, and an update-intent whose target never synced and whose create-intent had
   * already been GC'd would be attributable by neither, so it would survive eviction carrying the
   * revoked workspace's content. Here there is nothing to infer.
   *
   * Evicting a workspace this coordinator does not serve is a no-op: none of its state can belong
   * to another workspace, so there is nothing to discard. A UUID matches in any spelling.
   */
  evictWorkspace(workspaceId: WorkspaceId): Promise<void>;
  /**
   * Submit every queued intent to the application's server and apply each result
   * (ack/reject/conflict). At most one write per entity is on the wire, and writes to one entity are
   * sent in the order they were made: a write whose entity has an earlier write still queued or in
   * flight (or an unacknowledged create) is held, and the flush that settles that earlier write sends
   * it, so an overlapping flush resolves without it.
   *
   * A failed attempt (the submit throws, or the server answers `retry`) leaves the intent queued and
   * the flush goes on with the other entities' writes; that entity's later writes stay held. After a
   * `retry` verdict the intent waits out the verdict's delay, then the coordinator flushes it again;
   * a flush that runs before then does not send it. At the retry cap it is surfaced on `listRejects`.
   *
   * An answer is stored before it takes effect: the intent stays `pending`, and shows as such, until
   * its row and those of the writes the answer rebases or refuses are written, in one atomic write.
   * If that fails the flush rejects with nothing announced and the intent queued again, so the next
   * flush sends it again by its id and the server repeats its answer.
   *
   * A flush that runs to its end then collects garbage as {@link gc} does.
   */
  flush(): Promise<void>;
  /**
   * Garbage-collect terminal/superseded intents that no longer overlay a projection: `superseded`,
   * `abandoned`, `confirmed` at-or-below their entity's base revision, and `confirmed` of an entity
   * the feed deleted while the write was unanswered (see {@link applySyncBatch}). Prunes the
   * in-memory log and deletes their `intents` rows. A write superseded by an emit that is still
   * persisting stays until that emit has stored its replacement, since a failed emit queues it
   * again. Never collects a `queued` or `pending` intent (a write the server has not answered, sent
   * or not) or a `rejected` one (a conflict or reject still listed). Idempotent, and issues no
   * delete when nothing is collectable.
   *
   * The coordinator runs this itself at the end of every `flush` and `applySyncBatch`, and
   * `bootCoordinator` once at boot, so an application does not need to call it.
   */
  gc(): Promise<void>;
  /** True iff at least one conflict is currently surfaced. */
  hasConflict(): boolean;
  /** True iff at least one write is on `listRejects`. */
  hasReject(): boolean;
  /** True iff at least one intent is currently being retried after a failed attempt. */
  hasRetrying(): boolean;
  /** The conflicts currently surfaced for the user to resolve. */
  listConflicts(): ReadonlyArray<IntentConflict<V>>;
  /**
   * The writes that did not go through, for a notice: the plain rejects the server refused, then the
   * writes surfaced as unanswered at the retry cap, each with its {@link RejectReason}. Unanswered
   * writes are held in memory only: after a reload their intents are queued again with no failed
   * attempts, are sent by the next flush, and are surfaced again if they reach the cap again.
   */
  listRejects(): ReadonlyArray<SurfacedReject<V>>;
  /** Intents currently being retried after a failed attempt, for a calm "queued, retrying"
   * notice; distinct from `listRejects`, since these are still being sent. */
  listRetrying(): ReadonlyArray<IntentRetrying<V>>;
  /** Project an entity through the current optimistic log (base overlaid by active intent). */
  project(entityId: EntityId): ProjectedEntity<V> | undefined;
  /** Clear a resolved conflict and GC its rejected intent. Idempotent + persisted. */
  resolveConflict(intentId: IntentId): Promise<void>;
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
   * answered, retried, surfaced, acknowledged, discarded or evicted. Changes made in one turn of the
   * event loop are told once, in a microtask, and a state equal to the last one told is not told
   * again. The listener is not called with the state at subscription: read {@link syncState} for
   * that. Returns the function that stops it.
   */
  subscribeSyncState(listener: (state: SyncState<V>) => void): () => void;
  /** The writes not confirmed yet, {@link listRejects} and {@link listRetrying}, read together. */
  syncState(): SyncState<V>;
}

export interface CoordinatorOptions<V extends object, Table extends string = never> {
  /** The tables that take writes: the `entities` of the store's `ClientSchema`. */
  entities: EntityTables<Table>;
  /** Rehydrated log (e.g. from loadIntents) or empty. */
  initial?: IntentLog<V>;
  /**
   * Told when a flush nobody awaits rejects: the coordinator's own delayed flush after a `retry`
   * verdict, and `bootCoordinator`'s flush at boot. Such a flush rejects when the store could not
   * write an intent's status (a full or failing store), and the writes stay queued for the next
   * flush. A flush the application calls rejects to its caller instead. Absent: the error is
   * dropped.
   */
  onFlushError?: (error: unknown) => void;
  /**
   * Told about every exception the submit port threw: a transport failure, after which `flush`
   * queues the intent again, holds the later writes to its entity behind it and goes on with the
   * other entities. The coordinator cannot tell offline from a port that throws for one intent on
   * every attempt; such an intent reaches the retry cap once the server answers other writes and is
   * surfaced on `listRejects`, and this hook carries each error. Called once the intent is queued
   * again in memory; absent: the error is dropped.
   */
  onSubmitError?: (intentId: IntentId, error: unknown) => void;
  persistence: IntentPersistence<V>;
  /**
   * How many failed attempts at one intent the coordinator makes before it surfaces the intent on
   * `listRejects` as `'unanswered'` and stops sending it: `retry` verdicts, and submits that threw
   * in a flush in which the server answered another write. A submit that throws while every submit
   * of its flush throws is not counted: that is the device being offline, and an offline write is
   * sent when the connection returns. Default {@link DEFAULT_RETRY_ATTEMPT_CAP}.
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
   * Trace the write path: each emit's persistence and each submit's round trip become spans, children
   * of the `trace` context their intent was emitted with (`NewIntent.trace`), so a write flushed or
   * replayed later still joins the trace of the action that made it. The number of `queued` intents
   * (the backlog, an offline one included) is the `intent`/`queued` gauge (`recordGauge`), sampled
   * when it changes, and once at creation for a rehydrated log. Omit to trace nothing.
   */
  trace?: TraceSettings;
  /**
   * The single workspace this coordinator's log belongs to: the one its host store was booted for.
   * Not a filter applied to a mixed log: the store owns one PGlite database per workspace and user
   * and is torn down and rebuilt when the active workspace changes, so a log never holds two
   * workspaces' intents. Holding the id here makes that invariant explicit and checkable rather than
   * a consequence of how the consumer names its data dir, and it is what `evictWorkspace` matches
   * against.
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

/** What `revokeWorkspace` and `wipeStore` need of a coordinator; see {@link workspaceOf}. */
interface ServedWorkspace {
  /**
   * Runs `purge`, which deletes the log's rows, behind every durable write already under way, then
   * drops everything the coordinator holds in memory. Until `purge` resolves nothing is dropped, so if
   * it rejects the log is as it was. No write is sent or stored while it runs, and one emitted
   * meanwhile goes with the rest.
   */
  discard<T>(purge: () => Promise<T>): Promise<T>;
  readonly workspaceId: WorkspaceId;
}
const servedWorkspaces = new WeakMap<object, ServedWorkspace>();

/**
 * Each coordinator's private paths for `createSyncBackSink`, reached through `removeSyncedRows`,
 * `confirmedCreateEntities`, `collectConfirmedCreates` and `seededRowEntities` below.
 */
interface SyncBackHooks {
  collectCreates(entityTable: string, entityIds: ReadonlySet<EntityId>): Promise<void>;
  confirmedCreates(entityTable: string): ReadonlySet<EntityId>;
  removeBaseRows(entityIds: ReadonlySet<EntityId> | undefined): void;
  seededRows(): ReadonlyArray<EntityId>;
}
const syncBackHooks = new WeakMap<object, SyncBackHooks>();

export function createWritePathCoordinator<V extends object, Table extends string = never>(
  options: CoordinatorOptions<V, Table>
): WritePathCoordinator<V, Table> {
  const { entities, persistence, submit: submitPort, workspaceId } = options;
  const retryAttemptCap = options.retryAttemptCap ?? DEFAULT_RETRY_ATTEMPT_CAP;
  const scheduleRetry =
    options.scheduleRetry ?? ((fn: () => void, delayMs: number) => setTimeout(fn, delayMs));
  let log = options.initial ?? createLog<V>();
  // The entities the log was created with base rows for. No sink delivered them, so their table is
  // unknown until one declares or delivers them.
  const seededIds: ReadonlyArray<EntityId> = [...log.base.keys()];
  // In memory only, so the `intents` row keeps its six statuses: the failed-attempt count, the
  // calm-notice record, the intents waiting out a `retry` verdict's delay (their timer flushes them),
  // and the intents surfaced as unanswered at the cap. Each of these intents has been sent, so its
  // durable row is `pending`, which boot requeues: after a reload it flushes normally with its
  // attempt count restarted, and is surfaced again only if it reaches the cap again.
  const retryAttempts = new Map<IntentId, number>();
  const retrying = new Map<IntentId, IntentRetrying<V>>();
  const backoff = new Set<IntentId>();
  const unanswered = new Map<IntentId, SurfacedReject<V>>();
  // `listRejects`' list, rebuilt only once `log.rejects` or `unanswered` changed since it was built.
  let unansweredVersion = 0;
  let listedRejects:
    | {
        readonly list: ReadonlyArray<SurfacedReject<V>>;
        readonly refused: ReadonlyArray<IntentReject<V>>;
        readonly version: number;
      }
    | undefined;
  function forgetUnanswered(id: IntentId): boolean {
    if (!unanswered.delete(id)) return false;
    unansweredVersion += 1;
    return true;
  }
  // In memory only, like the retry bookkeeping, and kept only while tracing: the encoded trace
  // context each intent was emitted with, and when it last entered the queue (its emit, or its
  // requeue after a transport failure or a `retry` verdict) on the trace clock. Neither is a column
  // of the `intents` row, so the persisted format is unchanged and a row rehydrated by a later boot
  // has no context, starts its own trace, and reports no queue wait.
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
      if (syncStateListeners.size === 0) return;
      const state = coordinator.syncState();
      if (toldSyncState !== undefined && sameSyncState(toldSyncState, state)) return;
      toldSyncState = state;
      // oxlint-disable-next-line unicorn/no-useless-spread -- snapshot: a listener may (un)subscribe mid-delivery
      for (const listener of [...syncStateListeners]) listener(state);
    });
  }
  // After a transition that may have changed the intents' statuses: sample the backlog and tell
  // the sync-state listeners.
  function transitioned(): void {
    sampleQueued();
    syncStateChanged();
  }
  // The last `intent`/`queued` gauge sample: a sample is recorded only when the count changes.
  let queuedSampled = 0;
  // Samples the backlog after a transition that may have changed it; a scan of the log, so only
  // while tracing.
  function sampleQueued(): void {
    if (tracing === null) return;
    let queued = 0;
    for (const it of log.intents) if (it.status === 'queued') queued += 1;
    if (queued === queuedSampled) return;
    queuedSampled = queued;
    recordGauge('intent', 'queued', queued, tracing.sink, spanOptions(tracing));
  }
  // The intent is back in the queue: its next submit's wait counts from now.
  function requeued(id: IntentId): void {
    const queued = intentTraces.get(id);
    if (queued !== undefined && tracing !== null) queued.queuedAt = spanClock(tracing);
  }
  // Bumped by every `dropLog`. A flush captures this once per intent
  // and re-checks it after each await, so a flush parked across an eviction abandons the intent it
  // was carrying instead of writing it back. The re-read guard in `flush` cannot help here: an
  // intent parked inside `submitPort.submit` was claimed before the eviction, so it is already past
  // that check, and its captured `it` object still holds the revoked workspace's `change`, the same
  // field content `dropLog` purges `base` to protect.
  //
  // A counter rather than a boolean because eviction is not terminal: the coordinator keeps serving
  // (a revoked workspace can be re-granted, and a teardown is idempotent), so a latch would
  // poison every later flush.
  let evictionGeneration = 0;
  // Bumped by every `discard`: an emit whose turn on the persist chain comes after one it was made
  // before stores nothing, since the store it belonged to has been emptied.
  let discards = 0;
  // The durable half of every `emit` (one insert, which also marks the rows it supersedes) runs
  // behind the previous emit's, in emit order. Without it an emit that supersedes an intent whose
  // insert is still parked would mark a row that does not exist yet (a no-op), the insert would then
  // land as `queued`, and a reload would resurrect a write the log had superseded; rows would also
  // land in a different order than the log. The
  // in-memory transition stays synchronous and is never queued. The tail never rejects, so one
  // emit's persistence failure rejects only its own caller and the next emit still runs.
  let persistTail: Promise<void> = Promise.resolve();
  // Runs `op` behind every durable write already on the chain and puts it on the chain itself.
  function onPersistChain<T>(op: () => Promise<T>): Promise<T> {
    const run = persistTail.then(op);
    persistTail = run.then(
      () => {},
      () => {}
    );
    return run;
  }
  // Intents whose emit has not finished persisting them, each with that emit's outcome, which a
  // second emit of the id shares. `flush` leaves them queued: if the insert fails, `emit` rolls the
  // intent back and rejects, so it must not be on the wire by then.
  const unpersisted = new Map<IntentId, Promise<void>>();
  // Each intent an emit that is still persisting has superseded, with the id of that emit's intent.
  // A failed emit queues these writes again (`rollbackEmit`), so `gc` keeps them until it is stored.
  const supersededByUnpersisted = new Map<IntentId, IntentId>();
  // Writes superseded in memory by an emit still persisting whose rows a refused create has turned
  // `rejected`: if that emit fails, they come back as refused rather than queued.
  const refusedWhileSuperseded = new Set<IntentId>();
  // The dismissals whose durable delete is under way, by intent id.
  const dismissals = new Map<IntentId, Promise<void>>();
  // For each write the server had not answered when a project was evicted, the test of each such
  // eviction: its answer may hold a row of the project (see `settle`).
  const evictedSinceSent = new Map<IntentId, Array<EvictedWrites['namesProject']>>();
  // Queued writes a flush skipped because an earlier write to their entity was still unsettled.
  // Whichever flush settles that write sends them, so a write held by an overlapping
  // flush is not stranded until some later `flush()` call.
  const heldWrites = new Set<IntentId>();
  // The base map `log` carries, while this coordinator allocated it and has not handed it out
  // since. A sync writes into it in place, so one row costs O(1) rather than a copy of every
  // synced row. Any other map (the caller's `initial`, or one a `snapshot()` returned) is copied
  // once by the next sync, which then owns the copy: a log anyone else holds never changes. Every
  // machine transition passes `log.base` on by reference, so this stays the live map until then.
  let ownedBase: Map<EntityId, BaseRow<V>> | undefined;

  function writableBase(): Map<EntityId, BaseRow<V>> {
    if (ownedBase === undefined || ownedBase !== log.base) ownedBase = new Map(log.base);
    return ownedBase;
  }

  // Entities the feed deleted while they still had writes the server had not answered. A write of
  // one that the server then confirms has no row coming to let it go, so `dropGarbage` collects it
  // as the delete would have. An entity leaves the set when a row for it arrives, or when none of
  // its writes is unanswered any more. In memory only: a reload forgets it.
  const deletedWhileUnanswered = new Set<EntityId>();

  async function applySyncBatch(entries: ReadonlyArray<SyncBaseEntry<V>>): Promise<void> {
    if (entries.length === 0) return;
    const before = log.intents;
    log = syncBaseInto(log, writableBase(), entries);
    // Every deleted entity goes in; `dropGarbage` below keeps only those with unanswered writes.
    for (const entry of entries) {
      if ('deleted' in entry) deletedWhileUnanswered.add(entry.entityId);
      else deletedWhileUnanswered.delete(entry.entityId);
    }
    transitioned();
    const survivingIds = new Set(log.intents.map((it) => it.id));
    const collected = before.filter((it) => !survivingIds.has(it.id)).map((it) => it.id);
    forgetIntents(collected);
    await persistence.remove([...collected, ...dropGarbage()]);
  }

  // Removes the intents `isDropped` selects from the in-memory log, whatever their status, with their
  // notices and bookkeeping. Returns their ids for the caller to delete durably.
  function dropIntents(
    isDropped: (intent: Intent<Partial<V>>) => boolean
  ): ReadonlyArray<IntentId> {
    const dropped = new Set(log.intents.filter(isDropped).map((it) => it.id));
    if (dropped.size === 0) return [];
    log = {
      base: log.base,
      intents: log.intents.filter((it) => !dropped.has(it.id)),
      conflicts: log.conflicts.filter((conflict) => !dropped.has(conflict.intentId)),
      rejects: log.rejects.filter((reject) => !dropped.has(reject.intentId)),
    };
    for (const id of dropped) {
      retryAttempts.delete(id);
      intentTraces.delete(id);
      retrying.delete(id);
      backoff.delete(id);
      forgetUnanswered(id);
      heldWrites.delete(id);
      evictedSinceSent.delete(id);
    }
    transitioned();
    return [...dropped];
  }

  // Whole-log discard, `base` included. `base` holds last-synced field values (title, description,
  // every synced column) for every entity this session touched, so carrying it through eviction would
  // leave the revoked workspace's content readable in memory. Eviction is decoupled from store
  // teardown, so it cannot rely on teardown to collect it.
  function dropLog(): void {
    log = { base: new Map(), intents: [], conflicts: [], rejects: [] };
    transitioned();
    retryAttempts.clear();
    intentTraces.clear();
    retrying.clear();
    backoff.clear();
    unanswered.clear();
    unansweredVersion += 1;
    heldWrites.clear();
    evictedSinceSent.clear();
    deletedWhileUnanswered.clear();
    // Invalidate every flush currently parked mid-submit; see `evictionGeneration`.
    evictionGeneration += 1;
  }

  // Drops the in-memory bookkeeping of intents that left the log. None of them has retry
  // bookkeeping: a settle drops it, and a superseded intent never had any (see `emit`).
  function forgetIntents(ids: ReadonlyArray<IntentId>): void {
    for (const id of ids) {
      intentTraces.delete(id);
      heldWrites.delete(id);
    }
  }

  // Removes what `collectGarbage` selects from the in-memory log, except a write superseded by an
  // emit still persisting, and returns the ids for the caller to delete durably.
  function dropGarbage(): ReadonlyArray<IntentId> {
    const ids = collectGarbage(log).filter((id) => !supersededByUnpersisted.has(id));
    if (deletedWhileUnanswered.size > 0) {
      const unanswered = new Set<EntityId>();
      for (const it of log.intents) {
        if (it.status === 'queued' || it.status === 'pending') unanswered.add(it.entityId);
        else if (it.status === 'confirmed' && deletedWhileUnanswered.has(it.entityId)) {
          ids.push(it.id);
        }
      }
      for (const entityId of deletedWhileUnanswered) {
        if (!unanswered.has(entityId)) deletedWhileUnanswered.delete(entityId);
      }
    }
    if (ids.length === 0) return ids;
    const idSet = new Set(ids);
    forgetIntents(ids);
    log = {
      base: log.base,
      intents: log.intents.filter((it) => !idSet.has(it.id)),
      conflicts: log.conflicts,
      rejects: log.rejects,
    };
    return ids;
  }

  async function gc(): Promise<void> {
    const ids = dropGarbage();
    if (ids.length > 0) await persistence.remove(ids);
  }

  // Drops the synced base rows of `entityIds`, or every one when it is undefined; intents are
  // untouched. `createSyncBackSink` reaches it through `removeSyncedRows` for a snapshot `reset`,
  // and the batch re-adds the rows the new snapshot delivers. A hard delete reaches
  // `applySyncBatch` instead, which also collects the entity's confirmed intents.
  function removeBaseRows(entityIds: ReadonlySet<EntityId> | undefined): void {
    if (log.base.size === 0) return;
    if (entityIds === undefined) {
      ownedBase = new Map();
    } else {
      if (entityIds.size === 0) return;
      ownedBase = new Map(log.base);
      for (const id of entityIds) ownedBase.delete(id);
    }
    log = { base: ownedBase, intents: log.intents, conflicts: log.conflicts, rejects: log.rejects };
  }

  function isConfirmedCreate(it: Intent<Partial<V>>, entityTable: string): boolean {
    return (
      it.status === 'confirmed' &&
      it.expectedRevision === BASELESS_REVISION &&
      it.entityTable === entityTable
    );
  }

  // The entities of `entityTable` with a `confirmed` create. `createSyncBackSink` reads it when a
  // `reset` starts a snapshot.
  function confirmedCreates(entityTable: string): ReadonlySet<EntityId> {
    return new Set(
      log.intents.filter((it) => isConfirmedCreate(it, entityTable)).map((it) => it.entityId)
    );
  }

  // Collects the `confirmed` creates of `entityIds` in `entityTable`, from `intents` and then in
  // memory. `createSyncBackSink` runs it before its base sink writes a batch that leaves those
  // entities deleted or completes a snapshot without them, so a crash after that write cannot leave
  // the create showing a row the server does not have. If the delete fails the log still holds
  // them, so the batch delivered again collects them. The log may change during the delete, so they
  // are dropped from the log as it is then.
  async function collectCreates(
    entityTable: string,
    entityIds: ReadonlySet<EntityId>
  ): Promise<void> {
    await onPersistChain(async () => {
      const ids = log.intents
        .filter((it) => isConfirmedCreate(it, entityTable) && entityIds.has(it.entityId))
        .map((it) => it.id);
      if (ids.length === 0) return;
      await persistence.remove(ids);
      const idSet = new Set(ids);
      forgetIntents(ids);
      log = {
        base: log.base,
        intents: log.intents.filter((it) => !idSet.has(it.id)),
        conflicts: log.conflicts,
        rejects: log.rejects,
      };
      transitioned();
    });
  }

  // The seeded entities that still have a base row.
  function seededRows(): ReadonlyArray<EntityId> {
    return seededIds.filter((id) => log.base.has(id));
  }

  // Stores the server's answer to the in-flight intent `id`, then applies it to the log, so memory
  // never holds an answer the store does not. On the persist chain: every insert ahead of it has
  // landed, so its write reaches those rows, and an insert behind it stores the intent as the answer
  // left it (see `emit`). The log may change during the write (an emit, a sync, an eviction), so the
  // answer is applied to the log as it is then. Rejects with the log as it was.
  //
  // A conflict whose row names a project evicted since the write was sent is applied as a refusal:
  // the user still learns that the write did not go through, and the project's row is kept nowhere.
  async function settle(id: IntentId, answer: ServerResult<V>): Promise<void> {
    await onPersistChain(async () => {
      const before = log;
      const entityTable = before.intents.find((it) => it.id === id)?.entityTable;
      if (entityTable === undefined) return; // evicted while it was answered
      const namesEvicted =
        answer.type === 'conflict' &&
        evictedSinceSent
          .get(id)
          ?.some((namesProject) => namesProject(answer.currentValue, entityTable));
      const result: ServerResult<V> = namesEvicted === true ? { type: 'reject' } : answer;
      const answered = applyServerResult(before, id, result);
      const settled = answered.intents.find((it) => it.id === id);
      if (answered === before || settled === undefined) return;
      // A write that only an emit still persisting has superseded is `queued` in its row, and is
      // queued again if that emit fails, so a refused create takes it down too.
      const dependents = insertDependents(before, id);
      const refused = (result.type === 'ack' ? [] : (dependents ?? []))
        .filter((it) => it.status === 'queued' || supersededByUnpersisted.has(it.id))
        .map((it) => it.id);
      // The snapshot goes with the rejected row so the surfaced conflict, not just the rejected
      // intent, survives a reload.
      const conflict =
        result.type === 'conflict'
          ? { revision: result.currentRevision, value: result.currentValue }
          : undefined;
      await persistence.update(
        id,
        settled.status,
        settled.serverRevision,
        conflict,
        rebasedIds(before, answered),
        refused
      );
      log = applyServerResult(log, id, result, dependents !== undefined);
      for (const refusedId of refused) {
        if (supersededByUnpersisted.has(refusedId)) refusedWhileSuperseded.add(refusedId);
      }
      retryAttempts.delete(id);
      retrying.delete(id);
      evictedSinceSent.delete(id);
      transitioned();
    });
  }

  // Deletes the row of a listed write, then runs `forget` to drop it from memory. A second call for
  // the id joins the first. If the delete fails nothing was dropped, so the call can be made again.
  function dismiss(id: IntentId, forget: () => void): Promise<void> {
    const underWay = dismissals.get(id);
    if (underWay !== undefined) return underWay;
    const dismissed = onPersistChain(async () => {
      try {
        await persistence.remove([id]);
        forget();
      } finally {
        dismissals.delete(id);
      }
    });
    dismissals.set(id, dismissed);
    return dismissed;
  }

  // True iff `id`, claimed by a flush, has left the log while that flush awaited: only an eviction
  // removes a `pending` intent, so its server's answer is dropped.
  function evictedWhilePending(id: IntentId): boolean {
    return !log.intents.some((next) => next.id === id);
  }

  // True iff an earlier write to `it`'s entity is still queued: one a flush skipped (waiting out a
  // `retry` delay, surfaced as unanswered, still persisting) or one whose submit failed. It goes
  // first, so a later write to an entity never overtakes an earlier one.
  function awaitsEarlierWrite(it: Intent<Partial<V>>): boolean {
    for (const prior of log.intents) {
      if (prior.id === it.id) return false;
      if (prior.entityId === it.entityId && prior.status === 'queued') return true;
    }
    return false;
  }

  // Counts a failed attempt at `it`: a `retry` verdict, with its delay, or a submit that threw while
  // the server answered another write. Below the cap the intent is retrying, and after a `retry`
  // verdict it waits out the delay, after which its timer flushes it; at the cap it is surfaced on
  // `listRejects` as unanswered, and no flush sends it until `retryUnanswered`. An intent that left
  // the queue before it is counted (an overlapping flush claimed it, an eviction dropped it) is not
  // counted.
  function countFailedAttempt(it: Intent<Partial<V>>, retryAfterMs: number | undefined): void {
    const current = log.intents.find((next) => next.id === it.id);
    if (current === undefined || current.status !== 'queued') return;
    const attempt = (retryAttempts.get(it.id) ?? 0) + 1;
    retryAttempts.set(it.id, attempt);
    const record = {
      intentId: it.id,
      entityTable: it.entityTable,
      entityId: it.entityId,
      change: it.change,
      auditLabel: it.auditLabel,
    };
    syncStateChanged();
    if (attempt >= retryAttemptCap) {
      retrying.delete(it.id);
      unanswered.set(it.id, { ...record, reason: 'unanswered' });
      unansweredVersion += 1;
      return;
    }
    retrying.set(it.id, { ...record, attempt });
    if (retryAfterMs === undefined) return;
    backoff.add(it.id);
    scheduleRetry(() => {
      backoff.delete(it.id);
      // Nobody awaits this flush, so its failure (`flush()` itself threw, e.g. persistence I/O, not
      // a submit failure: those are caught in `flush`) goes to `onFlushError`. The intent is queued
      // in memory and replayable durably (its row is `pending`, or `queued` after a failed claim),
      // so the next flush still sends it.
      void flush().catch((error: unknown) => options.onFlushError?.(error));
    }, retryAfterMs);
  }

  async function flush(): Promise<void> {
    // Let every emit already under way finish persisting first, so `void emit(); flush()`
    // still sends the write, and one whose persistence fails has been rolled back, not sent.
    await persistTail;
    // The loop also visits writes pushed onto `work` at its end, once the in-flight write they were
    // held behind settles in this flush.
    const work = log.intents.filter((it) => it.status === 'queued');
    // Whether the server answered any submit of this flush, and the intents whose submit threw in
    // it. A throw counts as a failed attempt only when the server answered another write: when every
    // submit throws the device is offline as far as the coordinator can tell, and an offline write
    // must not use up its attempts and stop being sent.
    let answered = false;
    const thrown: Array<Intent<Partial<V>>> = [];
    for (const stale of work) {
      // Re-read the intent from the current log and claim it only if it is still queued. `work` is
      // snapshotted once, up front, but every iteration awaits, so by the time this one is reached
      // an overlapping flush may already have claimed, submitted, and settled it. Two flushes do
      // overlap in production: `flush()` is public API and several call sites do not await it, and
      // the retry auto-replay below fires a `void flush()` from a timer that knows nothing about a
      // flush already in flight. Without this check the stale entry would be re-submitted: a
      // duplicate write to the server and a durable `pending` row for an already-settled intent.
      //
      // This is the claim, and it is atomic: `submit()` transitions queued to pending synchronously
      // on the line below, before the first await, so no other flush can observe this intent as
      // queued once it is taken. `submit()` is a no-op for a non-queued intent (machine.ts), and
      // the coordinator must honour that rather than submit anyway.
      //
      // Narrower than an in-flight latch on `flush()` on purpose: a latch that made the second
      // caller return early would change what `await flush()` promises a caller (it would resolve
      // before the queue is drained) and would silently drop the retry auto-replay whenever a flush
      // happened to be in flight, in exactly the load-shed regime that path exists to serve.
      // Skipping a claimed intent leaves it owned by the flush that claimed it, and an intent that
      // is not claimed is still flushed by whichever call reaches it first.
      const it = log.intents.find((next) => next.id === stale.id);
      if (it === undefined || it.status !== 'queued') continue;
      // Its emit is still persisting it: an emit that started after the wait above. It stays
      // queued for the next flush, so a failed insert never leaves a sent write behind.
      if (unpersisted.has(it.id)) continue;
      // Waiting out a `retry` verdict's delay, or surfaced as unanswered until the user chooses: not
      // sent by this flush, and the later writes to its entity are held behind it below.
      if (backoff.has(it.id) || unanswered.has(it.id)) continue;
      // Held behind its entity's unacknowledged insert, which would make it PATCH a row the
      // server does not have yet, or behind another write to its entity still on the wire,
      // which would make whichever lands second 409 against this client's own write, or behind an
      // earlier write to its entity still queued. It stays queued; the flush that settles the write
      // it waits for sends it next (see the end of this loop), rebased by `applyServerResult` if
      // that write produced a later revision.
      if (awaitsInsert(log, it.id) || awaitsInFlight(log, it.id) || awaitsEarlierWrite(it)) {
        heldWrites.add(it.id);
        continue;
      }
      // Snapshot the eviction generation alongside the claim, so every await below can ask "was this
      // workspace revoked while I was parked?". Abandoning the whole batch rather than just this
      // intent is correct, not merely convenient: eviction emptied the log, so every remaining entry
      // in this stale snapshot is gone too.
      const generation = evictionGeneration;
      log = submit(log, it.id);
      transitioned();
      heldWrites.delete(it.id);
      try {
        // On the emit chain, like every status write, so rows change in the order the log did.
        await onPersistChain(() => persistence.update(it.id, 'pending'));
      } catch (error) {
        // The durable row still says `queued`, so put the in-memory intent back: left `pending`, no
        // later flush would pick it up and `awaitsInFlight` would hold every later write to its
        // entity behind it. The port never saw it, so it is not marked sent. Rethrown, so the
        // caller still sees the persistence failure.
        log = unsubmit(log, it.id);
        transitioned();
        throw error;
      }
      if (evictionGeneration !== generation) return;
      if (evictedWhilePending(it.id)) continue;
      let result;
      try {
        result = await inSpan('submit', 'sync', intentTraces.get(it.id), () =>
          submitPort.submit(it)
        );
      } catch (error) {
        // Evicted while the transport failed: the intent left memory with the workspace, so there
        // is nothing to requeue or report. Revoked: its durable row went too (`discard`).
        // Torn down: its row stays `pending`, and the next boot of the workspace queues it again.
        if (evictionGeneration !== generation) return;
        // Its project was evicted: its row is gone too, so it is not queued again or reported.
        if (evictedWhilePending(it.id)) continue;
        // Transport failure: no verdict, so it is not rejected, but the server may have applied
        // the write before the response was lost. Revert pending to queued in memory, marked sent
        // so that no later write supersedes it and a later flush replays it by `intent_id`. The
        // durable row stays `pending`: that marks it sent after a reload (see `bootCoordinator`).
        // This flush goes on with the other entities' writes: the later writes to this entity stay
        // held behind it (`awaitsEarlierWrite`). Whether it counts as a failed attempt is decided
        // once the flush knows whether the server answered anything.
        log = requeue(log, it.id);
        requeued(it.id);
        transitioned();
        // Reported, not swallowed: the coordinator cannot tell offline from a port that
        // throws for this intent every time, so it hands the adopter the error to tell apart.
        options.onSubmitError?.(it.id, error);
        thrown.push(it);
        continue;
      }
      // The verdict arrived for a workspace that was revoked while it was on the wire. Applying it
      // would write the revoked workspace's `change` back into `retrying` (public read model) or a
      // durable row into a table just cleared by column. The server's answer is simply moot.
      if (evictionGeneration !== generation) return;
      answered = true;
      if (evictedWhilePending(it.id)) continue;

      if (result.type === 'retry') {
        // Load shed: not a rejection. `applyServerResult` reverts pending to queued, marked sent,
        // preserving the optimistic overlay exactly like the transport-failure path above, whose
        // durable row stays `pending` the same way. Only this intent waits out the delay; the flush
        // goes on with the other entities' writes.
        log = applyServerResult(log, it.id, result);
        requeued(it.id);
        transitioned();
        countFailedAttempt(it, result.retryAfterMs);
        continue;
      }

      try {
        await settle(it.id, result);
      } catch (error) {
        // The row still says `pending`: queue the intent again as after a lost response, so the next
        // flush replays it by its id, ahead of the later writes to its entity. Rethrown, so the
        // caller sees the persistence failure.
        log = requeue(log, it.id);
        requeued(it.id);
        transitioned();
        throw error;
      }
      if (evictionGeneration !== generation) return;
      // Writes held behind this one, by this flush or an overlapping one: send them now, in
      // log order, rather than leaving them for a flush nobody may call.
      for (const next of log.intents) {
        if (next.entityId === it.entityId && heldWrites.delete(next.id)) work.push(next);
      }
    }
    if (answered) for (const it of thrown) countFailedAttempt(it, undefined);
    await gc();
  }

  const coordinator: WritePathCoordinator<V, Table> = {
    snapshot() {
      // The caller may keep this log, so the next sync must not write into its base map.
      ownedBase = undefined;
      return log;
    },

    project(entityId) {
      return project(log, entityId);
    },

    hasConflict() {
      return log.conflicts.length > 0;
    },

    hasReject() {
      return log.rejects.length > 0 || unanswered.size > 0;
    },

    hasRetrying() {
      return retrying.size > 0;
    },

    listConflicts() {
      return log.conflicts;
    },

    listRejects() {
      if (listedRejects?.refused !== log.rejects || listedRejects.version !== unansweredVersion) {
        listedRejects = {
          refused: log.rejects,
          version: unansweredVersion,
          list: [
            ...log.rejects.map((reject) => ({ ...reject, reason: 'refused' as const })),
            ...unanswered.values(),
          ],
        };
      }
      return listedRejects.list;
    },

    listRetrying() {
      return [...retrying.values()];
    },

    async resolveConflict(intentId) {
      // An unknown or already resolved id issues no DELETE.
      if (!log.conflicts.some((it) => it.intentId === intentId)) return;
      await dismiss(intentId, () => {
        log = clearConflict(log, intentId);
      });
    },

    async acknowledgeReject(intentId) {
      if (!log.rejects.some((it) => it.intentId === intentId)) return;
      await dismiss(intentId, () => {
        log = acknowledgeReject(log, intentId);
        syncStateChanged();
      });
    },

    retryUnanswered(intentId) {
      // Being discarded: sending it now could apply a write the user has just dropped.
      if (dismissals.has(intentId)) return;
      if (!forgetUnanswered(intentId)) return;
      retryAttempts.delete(intentId);
      syncStateChanged();
    },

    syncState() {
      let pending = 0;
      for (const it of log.intents) {
        if (it.status === 'queued' || it.status === 'pending') pending += 1;
      }
      return { pending, rejects: coordinator.listRejects(), retrying: coordinator.listRetrying() };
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
      if (!unanswered.has(intentId)) return;
      // It stays in `unanswered` until its row is gone, which keeps every flush from sending it.
      await dismiss(intentId, () => {
        forgetUnanswered(intentId);
        retryAttempts.delete(intentId);
        intentTraces.delete(intentId);
        evictedSinceSent.delete(intentId);
        log = {
          base: log.base,
          intents: log.intents.filter((it) => it.id !== intentId),
          conflicts: log.conflicts,
          rejects: log.rejects,
        };
        transitioned();
      });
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
      // An id already in the log is that intent again (a multi-tab follower replaying an emit
      // whose ack the replaced leader never sent), not a new write: appending it would duplicate the
      // durable row, and a failed insert would roll back the original.
      if (log.intents.some((it) => it.id === spec.id)) return;
      // Before the log changes, so a refused change leaves nothing behind.
      const change = jsonChange(spec.entityId, spec.change);
      // The prior not-yet-submitted writes to the entity that this one supersedes, persisted with
      // its insert so the durable log matches the in-memory transition. `supersededBy` is the same
      // predicate `createIntent` applies below, so the two cannot drift.
      const superseded = supersededBy(log, spec.entityId, spec.expectedRevision, change);
      log = createIntent(log, { ...spec, change });
      // Captured here, in the same synchronous turn as `createIntent`: an `emit` that appends while
      // this one's persistence is parked must not change which intent this call inserts.
      const created = log.intents.at(-1);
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
      const madeAfter = discards;
      // The span opens when the write's turn on the persist chain comes, so its `queuedMs` is the
      // wait behind the emits ahead of it.
      const persisted = onPersistChain(() =>
        inSpan('persist', 'intent', queued, async () => {
          try {
            if (discards !== madeAfter) return;
            // As the log holds it now: an answer stored while this waited may have rebased or
            // refused it. A write superseded meanwhile is stored `queued`: the emit that replaced it
            // is behind this one, and gives it up when it is stored itself. One evicted by a
            // teardown is stored as it was emitted.
            const current = log.intents.find((it) => it.id === created.id) ?? created;
            await persistence.insert(
              current.status === 'superseded' ? { ...current, status: 'queued' } : current,
              superseded
            );
          } catch (error) {
            // The caller is told this save failed, so it must not still be sent: drop the
            // intent and put back the writes it superseded. In memory only: the failed insert
            // changed no row, so theirs still say `queued`, or `rejected` when the create they
            // waited for was refused meanwhile.
            log = rollbackEmit(log, created.id, new Set(superseded), refusedWhileSuperseded);
            transitioned();
            intentTraces.delete(created.id);
            throw error;
          } finally {
            unpersisted.delete(created.id);
            for (const id of superseded) {
              if (supersededByUnpersisted.get(id) === created.id) {
                supersededByUnpersisted.delete(id);
                refusedWhileSuperseded.delete(id);
              }
            }
          }
        })
      );
      // Before anything can observe the new intent, so an emit made from there joins this one.
      unpersisted.set(created.id, persisted);
      transitioned();
      await persisted;
    },

    flush,

    async applySync(entityId, value, revision) {
      await applySyncBatch([{ entityId, value, revision }]);
    },

    applySyncBatch,

    async evict({ entities, intents, namesProject }) {
      const entityKeys = new Set(entities.map(({ id, table }) => rowKey(table, id)));
      // `base` and `deletedWhileUnanswered` do not say which table an id is of. Dropping too much
      // of them is safe: the next sync restores a `base` row.
      const idKeys = new Set(entities.map(({ id }) => idKey(id)));
      const intentKeys = new Set(intents.map(idKey));
      const isEvicted = (entityId: EntityId): boolean => idKeys.has(idKey(entityId));
      const base = writableBase();
      for (const entityId of base.keys()) if (isEvicted(entityId)) base.delete(entityId);
      log = { base, intents: log.intents, conflicts: log.conflicts, rejects: log.rejects };
      for (const entityId of deletedWhileUnanswered) {
        if (isEvicted(entityId)) deletedWhileUnanswered.delete(entityId);
      }
      const dropped = dropIntents(
        (it) => entityKeys.has(rowKey(it.entityTable, it.entityId)) || intentKeys.has(idKey(it.id))
      );
      for (const it of log.intents) {
        if (!awaitsAnswer(it)) continue;
        evictedSinceSent.set(it.id, [...(evictedSinceSent.get(it.id) ?? []), namesProject]);
      }
      await onPersistChain(async () => {
        // An answer stored after `evictProject` read the conflicts and before this ran, or being
        // stored when it did, is in the log by now.
        const late = new Set(
          log.conflicts
            .filter((it) => namesProject(it.serverValue, it.entityTable))
            .map((it) => it.intentId)
        );
        if (dropped.length === 0 && late.size === 0) return;
        await persistence.remove([...dropped, ...late]);
        dropIntents((it) => late.has(it.id));
      });
    },

    async evictWorkspace(evicted) {
      if (idKey(evicted) === idKey(workspaceId)) dropLog();
    },

    gc,
  };
  servedWorkspaces.set(coordinator, {
    discard: (purge) =>
      onPersistChain(async () => {
        const result = await purge();
        dropLog();
        discards += 1;
        return result;
      }),
    workspaceId,
  });
  syncBackHooks.set(coordinator, {
    collectCreates,
    confirmedCreates,
    removeBaseRows,
    seededRows,
  });
  sampleQueued();
  return coordinator;
}

/**
 * The workspace `coordinator` serves, and the way to discard it with its rows. Kernel-internal, for
 * `revokeWorkspace` and `wipeStore`. Throws for an object `createWritePathCoordinator` did not build,
 * whose log would silently outlive the deletion.
 */
export function workspaceOf(coordinator: object): ServedWorkspace {
  const served = servedWorkspaces.get(coordinator);
  if (served === undefined) {
    throw new TypeError('[store] not a coordinator of createWritePathCoordinator');
  }
  return served;
}

/**
 * Drop synced base rows from the coordinator's base map without touching intents: those of
 * `entityIds`, or all of them when it is undefined. The base map does not record which table a
 * row came from, so a sink whose coordinator serves several tables passes the entities it synced.
 * Kernel-internal (not exported from the package): `createSyncBackSink` calls it for an overlay
 * table's `reset`; its hard deletes go to `applySyncBatch`. A no-op for an object
 * `createWritePathCoordinator` did not build, such as a test double of `applySyncBatch`.
 */
export function removeSyncedRows(coordinator: object, entityIds?: ReadonlySet<EntityId>): void {
  syncBackHooks.get(coordinator)?.removeBaseRows(entityIds);
}

/**
 * The entities of `entityTable` with a `confirmed` create in the coordinator's log.
 * Kernel-internal, for `createSyncBackSink` at a `reset`. Empty for an object
 * `createWritePathCoordinator` did not build.
 */
export function confirmedCreateEntities(
  coordinator: object,
  entityTable: string
): ReadonlySet<EntityId> {
  return syncBackHooks.get(coordinator)?.confirmedCreates(entityTable) ?? new Set();
}

/**
 * Collect the `confirmed` creates of `entityIds` in `entityTable`, from `intents` and then in
 * memory; their other intents are left to `applySyncBatch`. Rejects with the log as it was when the
 * delete fails. Kernel-internal, for `createSyncBackSink` before it writes a batch that leaves
 * those entities deleted or completes a snapshot without them. A no-op for an object
 * `createWritePathCoordinator` did not build.
 */
export async function collectConfirmedCreates(
  coordinator: object,
  entityTable: string,
  entityIds: ReadonlySet<EntityId>
): Promise<void> {
  await syncBackHooks.get(coordinator)?.collectCreates(entityTable, entityIds);
}

/**
 * The entities the coordinator was created with base rows for that still have one. Kernel-internal,
 * for `createSyncBackSink` at a `reset`. Empty for an object `createWritePathCoordinator` did not
 * build.
 */
export function seededRowEntities(coordinator: object): ReadonlyArray<EntityId> {
  return syncBackHooks.get(coordinator)?.seededRows() ?? [];
}

// Whether two sync states list the same writes. A listed write's fields never change while it stays
// listed, except a retried write's `attempt`, so ids, reasons and attempts are enough.
function sameSyncState<V>(a: SyncState<V>, b: SyncState<V>): boolean {
  return (
    a.pending === b.pending &&
    a.rejects.length === b.rejects.length &&
    a.rejects.every(
      (reject, i) =>
        reject.intentId === b.rejects[i]?.intentId && reject.reason === b.rejects[i]?.reason
    ) &&
    a.retrying.length === b.retrying.length &&
    a.retrying.every(
      (entry, i) =>
        entry.intentId === b.retrying[i]?.intentId && entry.attempt === b.retrying[i]?.attempt
    )
  );
}

/**
 * Undo an emit whose durable half failed: drop the intent it appended and return the
 * writes it superseded to `queued`. Only an intent still `superseded` is restored; one that was
 * evicted while the emit was persisting stays gone (`gc` keeps them while the emit persists). One in
 * `refused` waited for a create the server has refused since: it is restored as refused, with its
 * notice. The dropped intent's own notice goes with it.
 */
function rollbackEmit<V extends object>(
  log: IntentLog<V>,
  createdId: IntentId,
  supersededIds: ReadonlySet<IntentId>,
  refused: ReadonlySet<IntentId>
): IntentLog<V> {
  const rejects = log.rejects.filter((it) => it.intentId !== createdId);
  const intents = log.intents
    .filter((it) => it.id !== createdId)
    .map((it) => {
      if (!supersededIds.has(it.id) || it.status !== 'superseded') return it;
      if (!refused.has(it.id)) return Object.freeze({ ...it, status: 'queued' as const });
      rejects.push(
        Object.freeze({
          intentId: it.id,
          entityTable: it.entityTable,
          entityId: it.entityId,
          change: it.change,
          auditLabel: it.auditLabel,
        })
      );
      return Object.freeze({ ...it, status: 'rejected' as const });
    });
  return { base: log.base, intents, conflicts: log.conflicts, rejects };
}
