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
import { spanClock, spanOptions, traceParent, type TraceSettings } from '../trace.js';
import {
  acknowledgeReject,
  applyServerResult,
  awaitsInFlight,
  awaitsInsert,
  clearConflict,
  collectGarbage,
  createIntent,
  createLog,
  project,
  requeue,
  submit,
  supersededBy,
  syncBaseInto,
  type BaseRow,
  type IntentConflict,
  type IntentLog,
  type IntentReject,
  type NewIntent,
  type ProjectedEntity,
  type ServerResult,
  type SyncBaseEntry,
} from './machine.js';
import type { IntentPersistence } from './store.js';

/** The API boundary: persist a submitted intent and report the server's verdict. */
export interface IntentSubmitPort<V extends object> {
  submit(intent: Intent<Partial<V>>): Promise<ServerResult<V>>;
}

/**
 * A calm-notice read model for an intent currently being bounded-retried after a `retry` verdict
 * — the client-side mirror of {@link IntentReject}, but the
 * intent is not rejected: its optimistic overlay stays live, queued for replay. `exhausted` is set
 * once `attempt` reaches the coordinator's retry cap; the intent is still preserved and queued at
 * that point (it will submit again on the next real flush trigger: manual flush, reconnect, boot),
 * only the coordinator's own delayed auto re-flush stops scheduling further attempts.
 */
export interface IntentRetrying<V> {
  readonly attempt: number;
  readonly auditLabel: string;
  readonly change: Partial<V>;
  readonly entityId: EntityId;
  readonly exhausted: boolean;
  readonly intentId: IntentId;
}

/** Bounded retry cap for a `retry`-verdict intent. */
export const DEFAULT_RETRY_ATTEMPT_CAP = 3;

export interface WritePathCoordinator<V extends object> {
  /** Durably acknowledge a surfaced plain reject and GC its rejected intent. Idempotent. */
  acknowledgeReject(intentId: IntentId): Promise<void>;
  /**
   * Sync-back: adopt the authoritative row and GC any confirmed intent (handoff). A row whose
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
   */
  applySyncBatch(entries: ReadonlyArray<SyncBaseEntry<V>>): Promise<void>;
  /**
   * Command to intent: validate the audit label, append (queued), and persist. The append is
   * immediate; overlapping emits persist one at a time, in call order, each writing exactly the
   * intent it appended. If persisting fails, the returned promise rejects and the append is undone:
   * the intent leaves the log (never sent) and the writes it superseded are queued again. `flush`
   * does not send an intent until its emit has persisted it. An intent whose id is already in the
   * log is ignored.
   */
  emit(spec: NewIntent<V>): Promise<void>;
  /**
   * Access-revocation invalidation: discard everything this coordinator holds for `workspaceId`:
   * every intent, every surfaced conflict/reject, every in-memory `base` row, and every durable
   * `intents` row for that workspace. Used by workspace eviction so a revoked workspace's
   * create-intents can no longer re-materialize a "deleted" row via the overlay, its queued intents
   * are never re-submitted, and its last-synced field values (title, description, …) do not linger
   * in the coordinator's base map. Idempotent.
   *
   * A coordinator serves exactly one workspace (see {@link CoordinatorOptions.workspaceId}), so
   * eviction is a whole-log discard rather than a per-intent match. A per-intent predicate would
   * have to infer an intent's owning workspace from its `change` payload or from a sibling
   * create-intent, and an update-intent whose target never synced and whose create-intent had
   * already been GC'd would be attributable by neither, so it would survive eviction carrying the
   * revoked workspace's content. Here there is nothing to infer.
   *
   * Evicting a workspace this coordinator does not serve is a no-op: none of its state can belong
   * to another workspace, so there is nothing to discard.
   */
  evictWorkspace(workspaceId: WorkspaceId): Promise<void>;
  /**
   * Submit every queued intent to the application's server and apply each result
   * (ack/reject/conflict). At most one write per entity is on the wire: a write whose entity has an
   * earlier write still in flight (or an unacknowledged create) is held, and the flush that settles
   * that earlier write sends it, so an overlapping flush resolves without it.
   */
  flush(): Promise<void>;
  /**
   * Garbage-collect terminal/superseded intents that no longer overlay a projection: `superseded`,
   * `abandoned`, and `confirmed` at-or-below their entity's base revision. Prunes the in-memory log
   * and persists the removal. Idempotent and a no-op when nothing is collectable, so it is safe to
   * call on a bounded cadence rather than after every mutation.
   */
  gc(): Promise<void>;
  /** True iff at least one conflict is currently surfaced. */
  hasConflict(): boolean;
  /** True iff at least one plain reject is currently surfaced. */
  hasReject(): boolean;
  /** True iff at least one intent is currently bounded-retrying after a load-shed. */
  hasRetrying(): boolean;
  /** The conflicts currently surfaced for the user to resolve. */
  listConflicts(): ReadonlyArray<IntentConflict<V>>;
  /** The plain rejects currently surfaced for a calm notice. */
  listRejects(): ReadonlyArray<IntentReject<V>>;
  /** Intents currently bounded-retrying after a load-shed, for a calm "queued, retrying" notice;
   * distinct from `listRejects`, since these are not rejected. */
  listRetrying(): ReadonlyArray<IntentRetrying<V>>;
  /** Project an entity through the current optimistic log (base overlaid by active intent). */
  project(entityId: EntityId): ProjectedEntity<V> | undefined;
  /** Clear a resolved conflict and GC its rejected intent. Idempotent + persisted. */
  resolveConflict(intentId: IntentId): Promise<void>;
  /** The current reconciliation state (for inspection/tests). */
  snapshot(): IntentLog<V>;
}

export interface CoordinatorOptions<V extends object> {
  /** Rehydrated log (e.g. from loadIntents) or empty. */
  initial?: IntentLog<V>;
  /**
   * Told about every exception the submit port threw: the transport failure `flush` treats as
   * offline, requeueing the intent and stopping the batch. Without it the error is not observable
   * anywhere, so a port that throws for one intent on every attempt would hold back later writes
   * silently. Called after the intent is queued again; absent: the error is dropped.
   */
  onSubmitError?: (intentId: IntentId, error: unknown) => void;
  persistence: IntentPersistence<V>;
  /**
   * How many `retry` verdicts the coordinator auto-replays for one intent before it stops
   * scheduling further delayed re-flushes (the intent stays queued for the next natural flush
   * trigger regardless). Default {@link DEFAULT_RETRY_ATTEMPT_CAP}.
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
   * a consequence of how the host app names its data dir, and it is what `evictWorkspace` matches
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

/** Each coordinator's private hard-delete path, for `removeSyncedRows`. */
const syncedRowRemovers = new WeakMap<
  object,
  (entityIds: ReadonlyArray<EntityId> | 'all') => void
>();

export function createWritePathCoordinator<V extends object>(
  options: CoordinatorOptions<V>
): WritePathCoordinator<V> {
  const { persistence, submit: submitPort, workspaceId } = options;
  const retryAttemptCap = options.retryAttemptCap ?? DEFAULT_RETRY_ATTEMPT_CAP;
  const scheduleRetry =
    options.scheduleRetry ?? ((fn: () => void, delayMs: number) => setTimeout(fn, delayMs));
  let log = options.initial ?? createLog<V>();
  // In memory only: a `retry` attempt count / calm-notice record does not need to survive
  // reload. On boot the intent is 'queued' (already true via `retryAttemptCap`'s requeue) and
  // flushes normally, restarting its attempt count fresh.
  const retryAttempts = new Map<IntentId, number>();
  const retrying = new Map<IntentId, IntentRetrying<V>>();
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
  // Bumped by every `evictWorkspace` that actually discards. A flush captures this once per intent
  // and re-checks it after each await, so a flush parked across an eviction abandons the intent it
  // was carrying instead of writing it back. The re-read guard in `flush` cannot help here: an
  // intent parked inside `submitPort.submit` was claimed before the eviction, so it is already past
  // that check, and its captured `it` object still holds the revoked workspace's `change`, the same
  // field content `evictWorkspace` purges `base` to protect.
  //
  // A counter rather than a boolean because eviction is not terminal: the coordinator keeps serving
  // (a revoked workspace can be re-granted, and `evictWorkspace` is idempotent), so a latch would
  // poison every later flush.
  let evictionGeneration = 0;
  // The durable half of every `emit` (its superseded updates, then its insert) runs behind the
  // previous emit's, in emit order. Without it two overlapping emits would interleave their writes:
  // an emit that supersedes an intent whose insert is still parked would UPDATE a row that does not
  // exist yet (a no-op), the insert would then land as `queued`, and a reload would resurrect a
  // write the log had superseded; rows would also land in a different order than the log. The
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
  // Intents whose emit has not finished persisting them. `flush` leaves them queued: if the
  // insert fails, `emit` rolls the intent back and rejects, so it must not be on the wire by then.
  const unpersisted = new Set<IntentId>();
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

  async function applySyncBatch(entries: ReadonlyArray<SyncBaseEntry<V>>): Promise<void> {
    if (entries.length === 0) return;
    const before = log.intents;
    log = syncBaseInto(log, writableBase(), entries);
    sampleQueued();
    const survivingIds = new Set(log.intents.map((it) => it.id));
    const collected = before.filter((it) => !survivingIds.has(it.id)).map((it) => it.id);
    await persistence.remove(collected);
  }

  // A hard delete of synced rows: their base rows go, so the map does not keep every row
  // the session ever synced. Reached from `createSyncBackSink` through `removeSyncedRows`.
  // `'all'` is a snapshot `reset`: every synced row is dropped, and the batch re-adds the rows the
  // new snapshot delivers. Intents are untouched either way.
  function removeBaseRows(entityIds: ReadonlyArray<EntityId> | 'all'): void {
    if (entityIds === 'all') {
      if (log.base.size === 0) return;
      ownedBase = new Map();
      log = {
        base: ownedBase,
        intents: log.intents,
        conflicts: log.conflicts,
        rejects: log.rejects,
      };
      return;
    }
    if (!entityIds.some((id) => log.base.has(id))) return;
    const base = writableBase();
    for (const id of entityIds) base.delete(id);
    log = { base, intents: log.intents, conflicts: log.conflicts, rejects: log.rejects };
  }

  async function flush(): Promise<void> {
    // Let every emit already under way finish persisting first, so `void emit(); flush()`
    // still sends the write, and one whose persistence fails has been rolled back, not sent.
    await persistTail;
    // The loop also visits writes pushed onto `work` at its end, once the in-flight write they were
    // held behind settles in this flush.
    const work = log.intents.filter((it) => it.status === 'queued');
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
      // Held behind its entity's unacknowledged insert, which would make it PATCH a row the
      // server does not have yet, or behind another write to its entity still on the wire,
      // which would make whichever lands second 409 against this client's own write. It stays
      // queued; the flush that settles the write it waits for sends it next (see the end of this
      // loop), rebased by `applyServerResult` if that write produced a later revision.
      if (awaitsInsert(log, it.id) || awaitsInFlight(log, it.id)) {
        heldWrites.add(it.id);
        continue;
      }
      // Snapshot the eviction generation alongside the claim, so every await below can ask "was this
      // workspace revoked while I was parked?". Abandoning the whole batch rather than just this
      // intent is correct, not merely convenient: eviction emptied the log, so every remaining entry
      // in this stale snapshot is gone too.
      const generation = evictionGeneration;
      log = submit(log, it.id);
      sampleQueued();
      heldWrites.delete(it.id);
      try {
        // On the emit chain: a failed emit that just requeued this intent in memory may
        // still have its durable `queued` write parked, which would otherwise land after this one.
        await onPersistChain(() => persistence.update(it.id, 'pending'));
      } catch (error) {
        // The durable row still says `queued`, so put the in-memory intent back: left `pending`, no
        // later flush would pick it up and `awaitsInFlight` would hold every later write to its
        // entity behind it. Rethrown, so the caller still sees the persistence failure.
        log = requeue(log, it.id);
        sampleQueued();
        throw error;
      }
      if (evictionGeneration !== generation) return;
      let result;
      try {
        result = await inSpan('submit', 'sync', intentTraces.get(it.id), () =>
          submitPort.submit(it)
        );
      } catch (error) {
        // Revoked while the transport failed: the durable row is already gone (removeByWorkspace),
        // so requeueing here would resurrect a row for a workspace this client may no longer read:
        // durable residue that nothing in memory remembers, which is the exact failure mode
        // `removeByWorkspace` exists to prevent. Drop it instead.
        if (evictionGeneration !== generation) return;
        // Transport failure: the server never saw this write, so it is not rejected.
        // Revert pending to queued so the next flush replays it, and stop the batch here (the
        // connection is down; later intents would fail the same way).
        log = requeue(log, it.id);
        requeued(it.id);
        sampleQueued();
        await persistence.update(it.id, 'queued');
        // Reported, not swallowed: the coordinator cannot tell offline from a port that
        // throws for this intent every time, so it hands the adopter the error to tell apart.
        options.onSubmitError?.(it.id, error);
        return;
      }
      // The verdict arrived for a workspace that was revoked while it was on the wire. Applying it
      // would write the revoked workspace's `change` back into `retrying` (public read model) or a
      // durable row into a table just cleared by column. The server's answer is simply moot.
      if (evictionGeneration !== generation) return;

      if (result.type === 'retry') {
        // Load shed: not a rejection. `applyServerResult` reverts pending to queued,
        // preserving the optimistic overlay exactly like the transport-failure path above.
        log = applyServerResult(log, it.id, result);
        requeued(it.id);
        sampleQueued();
        await persistence.update(it.id, 'queued');
        if (evictionGeneration !== generation) return;
        // A write that supersedes this intent while the durable `queued` write was parked has
        // already dropped its retry bookkeeping; recreating it would surface a dead write.
        const current = log.intents.find((next) => next.id === it.id);
        if (current === undefined || current.status !== 'queued') return;
        const attempt = (retryAttempts.get(it.id) ?? 0) + 1;
        retryAttempts.set(it.id, attempt);
        const exhausted = attempt >= retryAttemptCap;
        retrying.set(it.id, {
          intentId: it.id,
          entityId: it.entityId,
          change: it.change,
          auditLabel: it.auditLabel,
          attempt,
          exhausted,
        });
        // Stop this batch here too (as the offline path does) rather than hammering the rest of the
        // queued batch into an already-saturated server in the same tick. An exhausted intent stays
        // queued for the next natural flush trigger (manual flush/reconnect/boot), never rejected,
        // never reverted; only the coordinator's own auto re-flush schedule stops.
        if (!exhausted) {
          scheduleRetry(() => {
            // Fire-and-forget: a failure here means `flush()` itself threw (e.g. persistence I/O),
            // not a normal submit-port rejection (those are caught above). The intent is durably
            // and in memory 'queued' (a failed claim is requeued above), so the next real flush
            // trigger still recovers it; nothing to redo.
            void flush().catch(() => {});
          }, result.retryAfterMs);
        }
        return;
      }

      retryAttempts.delete(it.id);
      retrying.delete(it.id);
      const before = log;
      log = applyServerResult(log, it.id, result);
      sampleQueued();
      // The persistence awaits below yield to overlapping flushes, which settle other intents in
      // the live `log`; the stranded-status loop must only see this settle's transitions.
      const applied = log;
      const settled = log.intents.find((next) => next.id === it.id);
      if (settled !== undefined) {
        // Persist the authoritative snapshot on the terminal conflict transition so the surfaced
        // conflict, not just the rejected intent, survives reload/crash. `applyServerResult` maps a
        // conflict to `rejected` + a new `log.conflicts` entry; here the conflict is known directly
        // from `result`, so `{ revision, value }` is durably co-located on the rejected row.
        const conflict =
          result.type === 'conflict'
            ? { revision: result.currentRevision, value: result.currentValue }
            : undefined;
        await persistence.update(settled.id, settled.status, settled.serverRevision, conflict);
      }
      // A refused insert also rejects the writes held behind it; persist those too, so the
      // durable log matches the in-memory transition.
      const statusBefore = new Map(before.intents.map((prior) => [prior.id, prior.status]));
      for (const next of applied.intents) {
        if (next.id !== it.id && statusBefore.get(next.id) !== next.status) {
          await persistence.update(next.id, next.status);
        }
      }
      // Writes held behind this one, by this flush or an overlapping one: send them now, in
      // log order, rather than leaving them for a flush nobody may call.
      for (const next of log.intents) {
        if (next.entityId === it.entityId && heldWrites.delete(next.id)) work.push(next);
      }
    }
  }

  const coordinator: WritePathCoordinator<V> = {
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
      return log.rejects.length > 0;
    },

    hasRetrying() {
      return retrying.size > 0;
    },

    listConflicts() {
      return log.conflicts;
    },

    listRejects() {
      return log.rejects;
    },

    listRetrying() {
      return [...retrying.values()];
    },

    async resolveConflict(intentId) {
      const before = log;
      log = clearConflict(log, intentId);
      // Only persist when something actually changed (the pure fn returns the same log for an
      // unknown/already-resolved id), so a redundant resolve issues no DELETE.
      if (log !== before) await persistence.remove([intentId]);
    },

    async acknowledgeReject(intentId) {
      const before = log;
      log = acknowledgeReject(log, intentId);
      // Same shape as resolveConflict: only when the pure ack actually removed a reject is the
      // durable rejected row deleted, so it does not rehydrate on boot and a redundant ack issues no DELETE.
      if (log !== before) await persistence.remove([intentId]);
    },

    async emit(spec) {
      if (!isSemanticAuditLabel(spec.auditLabel)) {
        throw new Error(
          `intent for ${spec.entityId} has a non-semantic auditLabel: "${spec.auditLabel}"`
        );
      }
      // An id already in the log is that intent again (a multi-tab follower replaying an emit
      // whose ack the replaced leader never sent), not a new write: appending it would duplicate the
      // durable row, and a failed insert would roll back the original.
      if (log.intents.some((it) => it.id === spec.id)) return;
      // Persist any intents this one supersedes (prior not-yet-submitted writes to the entity)
      // before appending, so the durable log matches the in-memory transition. `supersededBy` is
      // the same predicate `createIntent` applies below, so the two cannot drift.
      const supersededIds = new Set(
        supersededBy(log, spec.entityId, spec.expectedRevision, spec.change)
      );
      const superseded = log.intents.filter((it) => supersededIds.has(it.id));
      log = createIntent(log, spec);
      sampleQueued();
      // Captured here, in the same synchronous turn as `createIntent`: an `emit` that appends while
      // this one's persistence is parked must not change which intent this call inserts.
      const created = log.intents.at(-1);
      if (created === undefined) return;
      // Read here, at enqueue: the persist (behind earlier emits' writes) and the submit (at the
      // next flush that reaches it) report their wait from this instant.
      const queued: IntentTrace | undefined =
        tracing === null ? undefined : { trace: spec.trace, queuedAt: spanClock(tracing) };
      if (queued !== undefined) intentTraces.set(created.id, queued);
      // A superseded intent never reaches `flush`'s settle path, so its retry bookkeeping goes here.
      // Kept aside, so a failed emit can hand it back with the intent it restores.
      const supersededRetries = superseded.map(
        (it) => [it.id, retryAttempts.get(it.id), retrying.get(it.id)] as const
      );
      for (const it of superseded) {
        retryAttempts.delete(it.id);
        intentTraces.delete(it.id);
        retrying.delete(it.id);
      }
      unpersisted.add(created.id);
      // The span opens when the write's turn on the persist chain comes, so its `queuedMs` is the
      // wait behind the emits ahead of it.
      const persisted = onPersistChain(() =>
        inSpan('persist', 'intent', queued, async () => {
          try {
            for (const it of superseded) await persistence.update(it.id, 'superseded');
            await persistence.insert(created);
          } catch (error) {
            // The caller is told this save failed, so it must not still be sent: drop the
            // intent and put back the writes it superseded, in memory now and durably below, before
            // the next emit's durable half runs behind this one.
            const before = log;
            log = rollbackEmit(log, created.id, supersededIds);
            sampleQueued();
            intentTraces.delete(created.id);
            const restored = superseded.filter(
              (it) => before.intents.find((prior) => prior.id === it.id)?.status === 'superseded'
            );
            for (const [id, attempt, record] of supersededRetries) {
              if (!restored.some((it) => it.id === id)) continue;
              if (attempt !== undefined) retryAttempts.set(id, attempt);
              if (record !== undefined) retrying.set(id, record);
            }
            for (const it of restored) {
              // Best effort: the persistence error being reported is the one that matters,
              // and a row whose `superseded` update never landed is still `queued` anyway.
              await persistence.update(it.id, 'queued').catch(() => {});
            }
            throw error;
          } finally {
            unpersisted.delete(created.id);
          }
        })
      );
      await persisted;
    },

    flush,

    async applySync(entityId, value, revision) {
      await applySyncBatch([{ entityId, value, revision }]);
    },

    applySyncBatch,

    async evictWorkspace(revoked) {
      if (revoked !== workspaceId) return;
      // Whole-log discard, `base` included. `base` holds last-synced field values (title,
      // description, every synced column) for every entity this session touched, so carrying it
      // through eviction would leave the revoked workspace's content readable in memory. Eviction
      // is decoupled from store teardown, so it cannot rely on teardown to collect it.
      log = { base: new Map(), intents: [], conflicts: [], rejects: [] };
      sampleQueued();
      retryAttempts.clear();
      intentTraces.clear();
      retrying.clear();
      heldWrites.clear();
      // Invalidate every flush currently parked mid-submit; see `evictionGeneration`.
      evictionGeneration += 1;
      // By column, not by the id set above: an id-set delete can only reach rows the in-memory log
      // still remembers, and it is precisely the rows it does not remember that are the durable
      // residue worth deleting. See `IntentPersistence.removeByWorkspace`.
      await persistence.removeByWorkspace(revoked);
    },

    async gc() {
      const ids = collectGarbage(log);
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      for (const id of ids) {
        retryAttempts.delete(id);
        intentTraces.delete(id);
        retrying.delete(id);
        heldWrites.delete(id);
      }
      log = {
        base: log.base,
        intents: log.intents.filter((it) => !idSet.has(it.id)),
        conflicts: log.conflicts,
        rejects: log.rejects,
      };
      await persistence.remove(ids);
    },
  };
  syncedRowRemovers.set(coordinator, removeBaseRows);
  sampleQueued();
  return coordinator;
}

/**
 * Drop the base rows of entities whose synced row was hard-deleted, so the coordinator's
 * base map does not keep every row the session ever synced. Kernel-internal (not exported from the
 * package): `createSyncBackSink` forwards an overlay table's deletes here. A no-op for an object
 * `createWritePathCoordinator` did not build, such as a test double of `applySyncBatch`.
 */
export function removeSyncedRows(
  coordinator: object,
  entityIds: ReadonlyArray<EntityId> | 'all'
): void {
  syncedRowRemovers.get(coordinator)?.(entityIds);
}

/**
 * Undo an emit whose durable half failed: drop the intent it appended and return the
 * writes it superseded to `queued`. Only an intent still `superseded` is restored; one that was
 * garbage-collected or evicted while the emit was persisting stays gone.
 */
function rollbackEmit<V extends object>(
  log: IntentLog<V>,
  createdId: IntentId,
  supersededIds: ReadonlySet<IntentId>
): IntentLog<V> {
  const intents = log.intents
    .filter((it) => it.id !== createdId)
    .map((it) =>
      supersededIds.has(it.id) && it.status === 'superseded'
        ? Object.freeze({ ...it, status: 'queued' as const })
        : it
    );
  return { base: log.base, intents, conflicts: log.conflicts, rejects: log.rejects };
}
