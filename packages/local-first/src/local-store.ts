// The kernel-lite tier, `createLocalStore`: an in-memory intent-log store that needs no
// infrastructure. No Postgres, no worker, no `@statebloom/view` dependency. It is the middle rung of
// StateBloom's data-layer gradient:
//
//   (1) local signal state (`defineView`)
//   (2) local intent-log store (this file)
//   (3) synced projection (full kernel)
//
// It is not a second reconciliation engine. It packages the existing pure machine, as the devtools
// demo composes it by hand:
//   - `createLog` / `createIntent` / `submit`: append a queued, then pending, intent (machine.ts);
//   - `project`: reconcile base ⊕ active intent (machine.ts, the one reconciliation rule);
//   - `stepCount` / `logAtStep`: time-travel over the store's step history (time-travel.ts).
// The only thing this module adds is a thin stateful shell: it holds the current `IntentLog<V>`,
// auto-assigns intent ids / monotonic timestamps so a caller can `update(entityId, change)` in one
// line, and makes the current projection reactive. With no sync, it is also the tier's handoff: an
// acknowledged write folds into base and a superseded one leaves the live log, which therefore holds
// only unsettled writes; time travel reads a step history kept apart from it.
//
// Reactivity without a `@statebloom/view` dependency. Signals live only in `@statebloom/view`, which
// `@statebloom/local-first` must not depend on (it would invert the layering and pull
// lit-html/motion into the zero-infrastructure tier). So the store inverts the dependency: it holds
// its current log in one injected `WritableSignal`, created via the required `SignalFactory` the
// caller supplies. A consumer that injects `@statebloom/view`'s `signal` gets signals-reactive
// projections: a `computed`/`effect` that calls `store.project(id)` reads that signal and re-runs on
// the next `update`, because `project` reads through the same signal `update` writes to.
// `@statebloom/local-first` itself stays signal-library-agnostic: the structural
// `WritableSignal`/`SignalFactory` types below are defined here and match `@statebloom/view`'s
// `signal`. The factory is required, not defaulted: a default non-tracking holder made a store whose
// `project()` a `computed` or a `defineView` template could read and never see change, with no
// error (#67). A consumer without signals passes `plainSignalFactory` by name and reacts through
// `subscribe(listener)`, which every store has. An example with the real `signal`, where a computed
// re-runs on dispatch, is examples/devtools-demo/src/local-store-todo.ts.

import { asIntentId, type EntityId, type IntentId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import { entityKey } from './id-key.js';
import {
  acknowledgeReject as acknowledgeRejectTx,
  applyServerResult,
  clearConflict as clearConflictTx,
  collectGarbage,
  createIntent,
  createLog,
  project,
  submit,
  syncBase,
  syncBaseBatch,
  type BaseRow,
  type IntentLog,
  type NewIntent,
  type ProjectedEntity,
  type ServerResult,
  type SyncBaseRow,
} from './intent/machine.js';
import { isSemanticAuditLabel } from './intent/coordinator.js';
import { logAtStep } from './time-travel.js';

/**
 * A readable+writable reactive cell, structurally matching `@statebloom/view`'s `signal`: calling it
 * reads the current value (and, in a real signals runtime, tracks the read); `.set` replaces it (and
 * notifies trackers). Defined here so `@statebloom/local-first` stays free of a `@statebloom/view`
 * dependency: the store is generic over any cell of this shape, and only the consumer injects a
 * concrete `signal`.
 */
export interface WritableSignal<T> {
  (): T;
  set(next: T): void;
}

/** Creates a fresh {@link WritableSignal} seeded with `initial`. `@statebloom/view`'s `signal` satisfies this. */
export type SignalFactory = <T>(initial: T) => WritableSignal<T>;

/** Per-update overrides. Every field is optional: omit them and the store fills sensible defaults so a
 *  caller can `update(entityId, change)` in one line. */
export interface LocalStoreUpdateMeta {
  /** Semantic (dotted) audit label for this write, e.g. `todo.title.update`. Defaults to `local.update`
   *  (a valid semantic label), so the same intent also passes the synced coordinator's `emit` guard. */
  readonly auditLabel?: string;
  /** The base revision this edit was computed against (causal base, invariant I3). Defaults to the
   *  current projection's revision, i.e. "edit the value as it reads right now"; for an entity with no
   *  base yet that already has a local create, that is the first stored revision (1), so the
   *  edit is not itself taken for a create. The very first write to an unknown entity is the
   *  create (revision 0). */
  readonly expectedRevision?: number;
  /** Explicit intent id. Defaults to an auto-assigned UUID, so the intent passes the persistence id contract unchanged. */
  readonly id?: IntentId;
  /** Explicit timestamp (drives last-writer-wins ordering). Defaults to an auto-assigned monotonic tick
   *  strictly greater than every prior intent's `ts`, so a later `update` always wins. */
  readonly ts?: number;
}

export interface LocalStoreOptions<V extends object> {
  /** Seed authoritative base rows the log sits over, keyed by raw entity id, all of `entityTable`. */
  readonly base?: Readonly<Record<string, BaseRow<V>>>;
  /** The `entityTable` of the intents `update` makes. Defaults to `'local'`. Name the table of the
   *  worker store's schema here when the log's intents move on to `createWritePathCoordinator`, which
   *  refuses any other. */
  readonly entityTable?: string;
  /** How many steps the time-travel history (`stepCount`/`logAt`/`projectionAt`) keeps; the
   *  live `log` lets go of settled intents regardless. Past the limit the oldest step goes once its
   *  write has settled, its effect folded into the history's base. While the oldest is still queued
   *  or pending, a later step that no longer shows (superseded, rejected) goes instead; with none,
   *  as for an edit queued behind a create, the history stays over the limit until one settles.
   *  Default: every step is kept. */
  readonly historyLimit?: number;
  /** The reactive-cell factory the store keeps its log in. Pass `@statebloom/view`'s `signal` so a
   *  `computed`, `effect` or `defineView` template that reads `project()` re-runs on the next write.
   *  Without signals, pass {@link plainSignalFactory} and react through `subscribe`. */
  readonly signalFactory: SignalFactory;
}

export interface LocalStore<V extends object> {
  /** Acknowledge (dismiss) a surfaced reject once its calm notice has shown. Thin wrapper over machine
   *  `acknowledgeReject`; drops the `IntentReject` and its rejected intent. No-op if unknown. */
  acknowledgeReject(intentId: IntentId): void;
  /** Adopt a surfaced conflict's server row, then clear the conflict: the row (`serverValue` at
   *  `serverRevision`) becomes the entity's base, as the synced tier's sync-back does, and the
   *  conflict and its rejected intent leave the log. A row older than the base already held is not
   *  adopted, nor is a `serverValue` that is not an object (the conflict is still cleared). Writes still unsettled for the entity keep overlaying
   *  the new base. No-op if the id is not a surfaced conflict. */
  adoptConflict(intentId: IntentId): void;
  /** Clear a surfaced conflict without adopting its server row (discard): drops the `IntentConflict`
   *  and its rejected intent, and leaves the base as it is. Thin wrapper over machine
   *  `clearConflict`. To keep the user's change instead, `update` again with the conflict's
   *  `serverRevision` as `expectedRevision`, then clear. No-op if the id is not a surfaced conflict. */
  clearConflict(intentId: IntentId): void;
  /** Append + submit an already-built intent spec (the escape hatch that shares the synced tier's own
   *  `NewIntent` builders verbatim). Returns the intent id. */
  dispatch(spec: NewIntent<V>): IntentId;
  /** The live log: a plain `IntentLog<V>` of the writes still unsettled over the current base. This
   *  is the seam into the synced tier: the same intents recorded here plug into
   *  `createWritePathCoordinator` unchanged (moving from tier 2 to tier 3 adds transport without
   *  rewriting intents). Settled intents leave it: an acknowledged write is folded into `base` (see
   *  `resolve`) and a superseded one is dropped, so its size, and the cost of `project`/`update`,
   *  follow the unsettled writes rather than the session. The full step history is
   *  `logAt(stepCount())`. */
  readonly log: IntentLog<V>;
  /** The step history truncated to its first `step` intents (pure; `logAtStep`), each intent with its
   *  latest status, over the history's base. An acknowledged step whose ack did not advance the
   *  revision of that base carries the next `serverRevision` instead, so `project` over this log
   *  shows its change, as the live projection does. `step` is clamped to range. */
  logAt(step: number): IntentLog<V>;
  /** Reconcile `entityId` through the current log (base overlaid by its active intent). Reads the
   *  backing signal, so a `@statebloom/view` `computed`/`effect` calling this re-runs on the next `update`.
   *  `entityTable` defaults to the store's; name it for an intent `dispatch` recorded for another. */
  project(entityId: EntityId, entityTable?: string): ProjectedEntity<V> | undefined;
  /** `entityId`'s reconciled value as of step `step` (`project` over `logAt(step)`): time travel. */
  projectionAt(
    entityId: EntityId,
    step: number,
    entityTable?: string
  ): ProjectedEntity<V> | undefined;
  /** Apply a server result to a pending intent: confirm `{type:'ack',serverRevision}`, reject
   *  `{type:'reject'}`, or a `{type:'conflict'}` snapshot. Thin wrapper over machine
   *  `applyServerResult`; a no-op if the intent is not `pending`. The local tier has no sync, so an
   *  ack is its handoff: the change is applied to the entity's base at the acknowledged
   *  revision (or the held one, if higher) and the confirmed intent leaves the live log. Afterwards
   *  every queued intent that is no longer held behind an unacknowledged insert is submitted: a
   *  write waiting on a create goes pending once the create acks, and a `retry` verdict's intent
   *  goes pending again, so both can be resolved in turn. A reject records an observable
   *  `IntentReject` in `log.rejects` (the "no silent revert" record) and the overlay drops. This is
   *  the seam the synced tier's server normally drives; the local tier exposes it so a consumer (e.g.
   *  a demo or a fully-offline app) can model the full optimistic lifecycle without transport. */
  resolve(intentId: IntentId, result: ServerResult<V>): void;
  /** Steps in the history: one per appended intent, up to `historyLimit`. A time-travel slider
   *  ranges over `[0, stepCount()]`. */
  stepCount(): number;
  /** Subscribe to log changes (fires after every `update`/`dispatch` with the new log). Returns an
   *  unsubscribe. Works with any `signalFactory`, including {@link plainSignalFactory}. */
  subscribe(listener: (log: IntentLog<V>) => void): () => void;
  /** The one-line ergonomic path: append + submit an optimistic change to `entityId`, auto-assigning a
   *  monotonic id/ts and defaulting the audit label + expected revision. Returns the intent id. */
  update(entityId: EntityId, change: Partial<V>, meta?: LocalStoreUpdateMeta): IntentId;
}

/** A non-tracking {@link SignalFactory} for a store used without signals: a plain holder with the
 *  `WritableSignal` shape (read via call, write via `.set`) and no dependency tracking. A `computed`,
 *  `effect` or template that reads such a store's `project()` does not re-run when it changes; use
 *  `subscribe` instead, or pass `@statebloom/view`'s `signal`. */
export const plainSignalFactory: SignalFactory = <T>(initial: T): WritableSignal<T> => {
  let current = initial;
  const read = (() => current) as WritableSignal<T>;
  read.set = (next: T) => {
    current = next;
  };
  return read;
};

/** One step of the time-travel history: an appended intent with its latest status. */
interface Step<V> {
  intent: Intent<Partial<V>>;
  replaced: boolean;
}

/** Whether a step still contributes to the history's newest projection. */
function shows<V>({ intent: { status }, replaced }: Step<V>): boolean {
  return status === 'queued' || status === 'pending' || (status === 'confirmed' && !replaced);
}

/** The row an acknowledged write leaves over `held`, at the higher of the two revisions. */
function acknowledgedRow<V extends object>(
  held: BaseRow<V> | undefined,
  { change, entityId, entityTable, serverRevision }: Intent<Partial<V>>
): SyncBaseRow<V> | undefined {
  if (serverRevision === undefined) return undefined;
  return {
    entityId,
    entityTable,
    value: { ...held?.value, ...change } as V,
    revision: Math.max(held?.revision ?? serverRevision, serverRevision),
  };
}

/**
 * Create an in-memory intent-log store. Packages the pure machine (`createLog`/`createIntent`/
 * `submit`/`project`) and time-travel (`stepCount`/`logAtStep`) behind a thin stateful shell, with
 * no reconciliation logic of its own. Entity-agnostic: `V` is any row value; the concrete entity
 * type (a todo, a bookmark, …) lives in the consumer, never here.
 */
export function createLocalStore<V extends object>(options: LocalStoreOptions<V>): LocalStore<V> {
  // The type requires it; this names the fix for a caller without TypeScript (a no-build page).
  if (typeof options?.signalFactory !== 'function') {
    throw new TypeError(
      "createLocalStore: pass `signalFactory`: `signal` from '@statebloom/view' for a store that " +
        "templates and computeds re-read, or `plainSignalFactory` from '@statebloom/local-first' " +
        'for a store you read through subscribe().'
    );
  }
  const ownTable = options.entityTable ?? 'local';
  const initial = createLog<V>({ [ownTable]: options.base ?? {} });
  // The store's one piece of reactive state: the current log. `project` reads it (so a real signal
  // tracks); `dispatch` writes it via `.set` (so a real signal notifies).
  const state: WritableSignal<IntentLog<V>> = options.signalFactory(initial);
  // The same log, untracked. The write paths read this one, so `update`/`dispatch` called inside an
  // `effect`, a `computed` or a `defineView` `state()` neither subscribes it to the log nor reports
  // a top-level signal read (SB203). `commit` sets both.
  let latest = initial;

  const listeners = new Set<(log: IntentLog<V>) => void>();
  // Monotonic counters for auto-assigned ids/timestamps. `clock` tracks the highest `ts` seen (explicit
  // or auto) so an auto `ts` is always strictly greater than every prior intent's; later update wins.
  let clock = 0;

  // The step history time travel reads, kept apart from the live log so that log can let go
  // of settled intents: one cell per appended intent, in append order, holding its latest status, over
  // the base as it stood before the oldest kept step. Each transition is recorded before it is
  // compacted, so a write keeps its last status here after it leaves the live log. `replaced` marks a
  // confirmed step whose change a server row adopted since took the place of: it no longer shows.
  const historyLimit = options.historyLimit ?? Number.POSITIVE_INFINITY;
  let historyBase = initial.base;
  const steps: Step<V>[] = [];
  const stepOf = new Map<IntentId, Step<V>>();

  // Bumped by every commit. A listener that writes re-enters `commit`, which notifies every listener
  // with the newer log; the outer loop then stops so no listener's last call carries a superseded log.
  let generation = 0;

  function commit(next: IntentLog<V>): void {
    const mine = ++generation;
    latest = next;
    state.set(next);
    for (const listener of listeners) {
      listener(next);
      if (generation !== mine) return;
    }
  }

  // Submit every queued intent that is not held behind an unacknowledged insert. The
  // machine's `submit` is already a no-op for a held or non-queued intent, so this only moves the ones
  // that are ready; it returns the same log when none are.
  function submitReleased(log: IntentLog<V>): IntentLog<V> {
    return log.intents.reduce(
      (next, it) => (it.status === 'queued' ? submit(next, it.id) : next),
      log
    );
  }

  // The tier's handoff. No sync delivers the row an ack produced, so the store applies each
  // confirmed change to its entity's base itself, at the acknowledged revision or the held one if
  // that is higher (nothing else advances this base), which lets the confirmed intent go
  // (`syncBaseBatch`). Superseded intents go too (`collectGarbage`): neither overlays any more.
  function compact(log: IntentLog<V>): IntentLog<V> {
    const rows = new Map<string, SyncBaseRow<V>>();
    for (const it of log.intents) {
      if (it.status !== 'confirmed') continue;
      const key = entityKey(it);
      const row = acknowledgedRow(rows.get(key) ?? log.base.get(key), it);
      if (row !== undefined) rows.set(key, row);
    }
    const folded = syncBaseBatch(log, [...rows.values()]);
    const collected = new Set(collectGarbage(folded));
    return collected.size === 0
      ? folded
      : { ...folded, intents: folded.intents.filter((it) => !collected.has(it.id)) };
  }

  // Bring the history back within `historyLimit`, one step at a time (rule: `historyLimit`'s doc).
  function trimHistory(): void {
    while (steps.length > historyLimit) {
      const oldest = steps[0];
      if (oldest === undefined) return;
      const { status } = oldest.intent;
      let index = 0;
      if (status === 'queued' || status === 'pending') {
        index = steps.findIndex((step) => !shows(step));
        if (index === -1) return;
      } else if (shows(oldest)) {
        // Folded as `compact` folds it into the live base.
        const key = entityKey(oldest.intent);
        const row = acknowledgedRow(historyBase.get(key), oldest.intent);
        if (row !== undefined) historyBase = new Map(historyBase).set(key, Object.freeze(row));
      }
      const [dropped] = steps.splice(index, 1);
      if (dropped !== undefined) stepOf.delete(dropped.intent.id);
    }
  }

  // Record a transition's intents in the history: a new step for `appended`, the latest status for
  // every intent already kept.
  function record(log: IntentLog<V>, appended?: IntentId): void {
    for (const intent of log.intents) {
      const step = stepOf.get(intent.id);
      if (step !== undefined) {
        step.intent = intent;
      } else if (intent.id === appended) {
        const added = { intent, replaced: false };
        steps.push(added);
        stepOf.set(intent.id, added);
      }
    }
    trimHistory();
  }

  // A step's intent as `project` must read it over the history's base. `project` lets a confirmed
  // write go once base has its revision, which holds for a base a server feeds. This tier's acks may
  // repeat or go below the held revision, and the step's change is still not in that base.
  function overHistoryBase({ intent, replaced }: Step<V>): Intent<Partial<V>> {
    const { serverRevision, status } = intent;
    const held = historyBase.get(entityKey(intent))?.revision;
    if (status !== 'confirmed' || replaced || held === undefined) return intent;
    return serverRevision === undefined || serverRevision > held
      ? intent
      : { ...intent, serverRevision: held + 1 };
  }

  // The history as one log, with the live log's conflicts and rejects. Reads `state`, so a reactive
  // caller tracks it: every step lands with a commit.
  function history(): IntentLog<V> {
    const { conflicts, rejects } = state();
    return { base: historyBase, intents: steps.map(overHistoryBase), conflicts, rejects };
  }

  // Clear a surfaced conflict, first adopting its server row into base when `adopt`. The conflict's
  // rejected intent leaves the history with it, as an acknowledged reject's does. An adopted row
  // has no step, so it goes into the history's base too (under the same no-regress rule), and
  // `projectionAt(entity, stepCount())` agrees with `project(entity)`.
  function dropConflict(intentId: IntentId, adopt: boolean): void {
    const conflict = latest.conflicts.find((c) => c.intentId === intentId);
    if (conflict === undefined) return;
    // A custom submit port can report a conflict without a server row: there is none to adopt.
    const row: unknown = conflict.serverValue;
    adopt &&= typeof row === 'object' && row !== null && !Array.isArray(row);
    const key = entityKey(conflict);
    // Nor is a row older than the live base's: the history must not take what the live base refuses.
    adopt &&= conflict.serverRevision >= (latest.base.get(key)?.revision ?? 0);
    const { entityId, entityTable, serverRevision, serverValue } = conflict;
    const adopted = adopt
      ? syncBase(latest, entityTable, entityId, serverValue, serverRevision)
      : latest;
    if (adopt) {
      historyBase = syncBase(
        { base: historyBase, intents: [], conflicts: [], rejects: [] },
        entityTable,
        entityId,
        serverValue,
        serverRevision
      ).base;
      for (const step of steps) {
        if (step.intent.status === 'confirmed' && entityKey(step.intent) === key) {
          step.replaced = true;
        }
      }
    }
    const next = clearConflictTx(adopted, intentId);
    const step = stepOf.get(intentId);
    if (step !== undefined) {
      steps.splice(steps.indexOf(step), 1);
      stepOf.delete(intentId);
    }
    record(next);
    commit(next);
  }

  // Defined as a closure (not a `this`-bound method) so it stays correct under destructuring.
  function dispatch(spec: NewIntent<V>): IntentId {
    // The same contract the synced tier enforces, so an intent recorded here plugs into
    // `createWritePathCoordinator` unchanged: fail at the first tier, with the coordinator's message.
    if (!isSemanticAuditLabel(spec.auditLabel)) {
      throw new Error(
        `intent for ${spec.entityId} has a non-semantic auditLabel: "${spec.auditLabel}"`
      );
    }
    clock = Math.max(clock, spec.ts);
    const next = submitReleased(createIntent(latest, spec));
    record(next, spec.id);
    commit(compact(next));
    return spec.id;
  }

  return {
    get log() {
      return state();
    },

    project(entityId, entityTable = ownTable) {
      return project(state(), entityTable, entityId);
    },

    stepCount() {
      state(); // tracked like every other read: a step lands with the commit that writes the log
      return steps.length;
    },

    projectionAt(entityId, step, entityTable = ownTable) {
      return project(logAtStep(history(), step), entityTable, entityId);
    },

    logAt(step) {
      return logAtStep(history(), step);
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    dispatch,

    update(entityId, change, meta = {}) {
      const id = meta.id ?? asIntentId(crypto.randomUUID());
      const ts = meta.ts ?? clock + 1;
      // Unpinned: the current projection's revision. For an entity whose only row is a local create
      // that is the first stored revision, 1 (`project`), so the edit is not itself taken for a
      // create; a wholly unknown entity's first write is the create (0).
      const expectedRevision =
        meta.expectedRevision ?? project(latest, ownTable, entityId)?.revision ?? 0;
      return dispatch({
        id,
        entityTable: ownTable,
        entityId,
        change,
        expectedRevision,
        auditLabel: meta.auditLabel ?? 'local.update',
        ts,
      });
    },

    resolve(intentId, result) {
      const next = submitReleased(applyServerResult(latest, intentId, result));
      record(next);
      commit(compact(next));
    },

    clearConflict(intentId) {
      dropConflict(intentId, false);
    },

    adoptConflict(intentId) {
      dropConflict(intentId, true);
    },

    acknowledgeReject(intentId) {
      const current = latest;
      const next = acknowledgeRejectTx(current, intentId);
      // The acknowledged reject's intent leaves the history with it, as it leaves the live log.
      const step = next === current ? undefined : stepOf.get(intentId);
      if (step !== undefined) {
        steps.splice(steps.indexOf(step), 1);
        stepOf.delete(intentId);
      }
      commit(next);
    },
  };
}
