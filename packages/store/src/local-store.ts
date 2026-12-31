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
//   - `createLog` / `appendIntent` / `submit`: append a queued, then pending, intent (machine.ts);
//   - `project`: reconcile base ⊕ active intent (machine.ts, the one reconciliation rule);
//   - `stepCount` / `logAtStep`: time-travel over the store's step history (time-travel.ts).
// The only thing this module adds is a thin stateful shell: it holds the current `IntentLog<V>`,
// auto-assigns intent ids / monotonic timestamps so a caller can `update(entityId, change)` in one
// line, and makes the current projection reactive. It keeps the writes apart by entity and hands the
// machine one entity's log at a time, so a write costs what that entity's writes cost, however many
// other entities there are; the whole `log` is put together when somebody reads it. With no sync, it is also the tier's handoff: an
// acknowledged write folds into base and a superseded one leaves the live log, which therefore holds
// only unsettled writes; time travel reads a step history kept apart from it.
//
// Reactivity without a `@statebloom/view` dependency. Signals live only in `@statebloom/view`, which
// `@statebloom/store` must not depend on (it would invert the layering and pull
// lit-html/motion into the zero-infrastructure tier). So the store inverts the dependency: its
// readers subscribe to injected `WritableSignal`s, created via the required `SignalFactory` the
// caller supplies, one for the log and one for each entity somebody reads. A consumer that injects
// `@statebloom/view`'s `signal` gets signals-reactive projections: a `computed`/`effect` that calls
// `store.project(id)` reads that entity's signal and re-runs on the next write to it.
// `@statebloom/store` itself stays signal-library-agnostic: the structural
// `WritableSignal`/`SignalFactory` types below are defined here and match `@statebloom/view`'s
// `signal`. The factory is required, not defaulted: a default non-tracking holder made a store whose
// `project()` a `computed` or a `defineView` template could read and never see change, with no
// error (#67). A consumer without signals passes `plainSignalFactory` by name and reacts through
// `subscribe(listener)`, which every store has. An example with the real `signal`, where a computed
// re-runs on emit, is examples/devtools-demo/src/local-store-todo.ts.

import { asIntentId, type EntityId, type IntentId } from '@statebloom/core';
import type { Intent, Unsubscribe } from '@statebloom/boundaries';
import { entityKey, rowKey } from './id-key.js';
import {
  acknowledgeReject as acknowledgeRejectTx,
  applyServerResult,
  clearConflict as clearConflictTx,
  collectGarbage,
  appendIntent,
  createLog,
  findIntent,
  project,
  submit,
  syncBase,
  syncBaseBatch,
  syncOutcome,
  writeOutcome,
  type BaseRow,
  type IntentConflict,
  type IntentLog,
  type IntentReject,
  type NewIntent,
  type ProjectedEntity,
  type ServerResult,
  type SyncBaseEntry,
} from './intent/machine.js';
import { isSemanticAuditLabel } from './intent/coordinator.js';
import { jsonChange } from './intent/json-change.js';
import { checkCount } from './number-checks.js';
import { logAtStep } from './time-travel.js';

/**
 * A readable+writable reactive cell, structurally matching `@statebloom/view`'s `signal`: calling it
 * reads the current value (and, in a real signals runtime, tracks the read); `.set` replaces it (and
 * notifies trackers). Defined here so `@statebloom/store` stays free of a `@statebloom/view`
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
  /** Explicit timestamp. One that is not above that of the store's last write is raised above it, so a
   *  later `update` always wins. Defaults to the next tick after the last write. */
  readonly createdAt?: number;
  /** The base revision this edit was computed against (causal base, invariant I3). Defaults to the
   *  current projection's revision, i.e. "edit the value as it reads right now"; for an entity with no
   *  base yet that already has a local create, that is the first stored revision (1), so the
   *  edit is not itself taken for a create. The very first write to an unknown entity is the
   *  create. 0 makes the write a create, any other revision an update. */
  readonly expectedRevision?: number;
  /** Explicit intent id. Defaults to an auto-assigned UUID, so the intent passes the persistence id contract unchanged. */
  readonly id?: IntentId;
}

export interface LocalStoreOptions<V extends object> {
  /** Seed authoritative base rows the log sits over, keyed by raw entity id, all of `entityTable`. One
   *  UUID in two spellings is one row, so a `base` that has both throws. */
  readonly base?: Readonly<Record<string, BaseRow<V>>>;
  /** The `entityTable` of the intents `update` makes. Defaults to `'local'`. Name the table of the
   *  synced store's schema here when the log's intents move on to `createWritePathCoordinator`, which
   *  refuses any other. */
  readonly entityTable?: string;
  /** How many steps the time-travel history (`stepCount`/`logAt`/`projectionAt`) keeps; the
   *  live `log` lets go of settled intents regardless. Past the limit the oldest step goes once its
   *  write has settled, its effect folded into the history's base. While the oldest is still queued
   *  or pending, a later step that no longer shows (superseded, rejected) goes instead; with none,
   *  as for an edit queued behind a create, the history stays over the limit until one settles.
   *  A whole number from 0, or `Infinity`, the default, which keeps every step; `createLocalStore`
   *  throws a `RangeError` for any other. */
  readonly historyLimit?: number;
  /** The reactive-cell factory for the store's signals. Pass `@statebloom/view`'s `signal` so a
   *  `computed`, `effect` or `defineView` template that reads `project()` re-runs on the next write
   *  to that entity.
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
   *  adopted, nor is one the server deleted since (it acknowledged a delete after it reported the conflict),
   *  nor a `serverValue` that is not an object (the conflict is still cleared). Writes still unsettled for the entity keep overlaying
   *  the new base. No-op if the id is not a surfaced conflict. */
  adoptConflict(intentId: IntentId): void;
  /** Apply a server result to a pending intent: confirm `{kind:'ack',serverRevision}`, reject
   *  `{kind:'reject'}`, or a `{kind:'conflict'}` snapshot. Thin wrapper over machine
   *  `applyServerResult`; a no-op if the intent is not `pending`. The local tier has no sync, so an
   *  ack is its handoff: the change is applied to the entity's base at the acknowledged
   *  revision (or the held one, if higher), or the base row goes for a delete, and the confirmed intent
   *  leaves the live log. So acknowledge with the revision this write produced: one that includes the
   *  write of somebody else would have the next edit overwrite it without a conflict. Afterwards every queued intent of the entity that is no longer held behind an
   *  unacknowledged insert is submitted: a write waiting on a create goes pending once the create acks,
   *  and a `retry` verdict's intent goes pending again, so both can be resolved in turn. A reject records an observable
   *  `IntentReject` in `log.rejects` (the "no silent revert" record) and the overlay drops. This is
   *  the seam the synced tier's server normally drives; the local tier exposes it so a consumer (e.g.
   *  a demo or a fully-offline app) can model the full optimistic lifecycle without transport. */
  applyServerResult(intentId: IntentId, result: ServerResult<V>): void;
  /** Clear a surfaced conflict without adopting its server row (discard): drops the `IntentConflict`
   *  and its rejected intent, and leaves the base as it is. Thin wrapper over machine
   *  `clearConflict`. To keep the user's change instead, `update` again with the conflict's
   *  `serverRevision` as `expectedRevision`, then clear: that `update` makes the server row the base, since it
   *  is a write to that row. No-op if the id is not a surfaced conflict. */
  clearConflict(intentId: IntentId): void;
  /** Add a write, as `emit` of the synced store does: append + submit an already-built intent spec (the
   *  escape hatch that shares the synced tier's own `NewIntent` builders verbatim), a delete (`op`
   *  `'delete'`) for example. It is done when it returns, with the intent id, where that of the synced
   *  store returns a promise. Throws for an id that a write in `log` or in the step history has.
   *
   *  The log keeps a copy of `change`, the one the synced store keeps: keys holding `undefined` are dropped,
   *  so the value below shows, and `-0` is `0`, at any depth. Throws, changing nothing, for a value JSON
   *  cannot store, a `Date` or a `Map` for example. */
  emit(spec: NewIntent<V>): IntentId;
  /** The live log: a plain `IntentLog<V>` of the writes still unsettled over the current base, put
   *  together when it is read (once per write; a reader of `log` re-runs on every write). This
   *  is the seam into the synced tier: the same intents recorded here plug into
   *  `createWritePathCoordinator` unchanged (moving from tier 2 to tier 3 adds transport without
   *  rewriting intents). Settled intents leave it: an acknowledged write is folded into `base` (see
   *  `applyServerResult`) and a superseded one is dropped, so its size follows the unsettled writes rather than
   *  the session. A store without a server settles them by calling `applyServerResult`. The cost of
   *  `project`/`update`/`applyServerResult` follows the unsettled writes of their entity alone, as long as
   *  `log` is unread, nothing subscribes and `historyLimit` is unset. The full step history is
   *  `logAt(stepCount())`. */
  readonly log: IntentLog<V>;
  /** The step history truncated to its first `step` intents (pure; `logAtStep`), each intent with its
   *  latest status, over the history's base. An acknowledged step whose ack did not advance the
   *  revision of that base carries the next `serverRevision` instead, so `project` over this log
   *  shows its change, as the live projection does. `step` is clamped to range. */
  logAt(step: number): IntentLog<V>;
  /** Reconcile `entityId` through the current log (base overlaid by its active intent). Reads the
   *  entity's signal, so a `@statebloom/view` `computed`/`effect` calling this re-runs on the next write
   *  to this entity, and on no other.
   *  `entityTable` defaults to the store's; name it for an intent `emit` recorded for another. */
  project(entityId: EntityId, entityTable?: string): ProjectedEntity<V> | undefined;
  /** `entityId`'s reconciled value as of step `step` (`project` over `logAt(step)`): time travel. */
  projectionAt(
    entityId: EntityId,
    step: number,
    entityTable?: string
  ): ProjectedEntity<V> | undefined;
  /** Steps in the history: one per appended intent, up to `historyLimit`. A time-travel slider
   *  ranges over `[0, stepCount()]`. */
  stepCount(): number;
  /** Subscribe to log changes (fires after every `update`/`emit` with the new log, which is then
   *  put together over every entity). Returns an
   *  unsubscribe. What a `listener` throws is logged with `console.error`: the write is made, and the
   *  other listeners are called. One that is subscribed during a call hears of the next change. Works
   *  with any `signalFactory`, including {@link plainSignalFactory}. */
  subscribe(listener: (log: IntentLog<V>) => void): Unsubscribe;
  /** The one-line ergonomic path: append + submit an optimistic change to `entityId`, auto-assigning a
   *  monotonic id/ts and defaulting the audit label + expected revision. Returns the intent id. The
   *  `change` is copied, and refused, as by `emit`. */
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

/** What an acknowledged write leaves over `held`: its row, at the higher of the two revisions, or none. */
function acknowledged<V extends object>(
  held: BaseRow<V> | undefined,
  { change, entityId, entityTable, op, serverRevision }: Intent<Partial<V>>
): SyncBaseEntry<V> | undefined {
  if (serverRevision === undefined) return undefined;
  if (op === 'delete') return { entityId, entityTable, deleted: true };
  return {
    entityId,
    entityTable,
    value: { ...held?.value, ...change } as V,
    revision: Math.max(held?.revision ?? serverRevision, serverRevision),
  };
}

/** Changes `held` as one entity's list changed from `prev` to `next`: the items that left it go, and
 *  the others are set, each in its place. */
function replace<Item>(
  held: Map<IntentId, Item>,
  prev: ReadonlyArray<Item>,
  next: ReadonlyArray<Item>,
  idOf: (item: Item) => IntentId
): void {
  if (prev === next) return;
  const kept = new Set(next.map(idOf));
  for (const item of prev) if (!kept.has(idOf(item))) held.delete(idOf(item));
  for (const item of next) held.set(idOf(item), item);
}

/**
 * Create an in-memory intent-log store. Packages the pure machine (`createLog`/`appendIntent`/
 * `submit`/`project`) and time-travel (`stepCount`/`logAtStep`) behind a thin stateful shell, with
 * no reconciliation logic of its own. Entity-agnostic: `V` is any row value; the concrete entity
 * type (a todo, a bookmark, …) lives in the consumer, never here.
 */
export function createLocalStore<V extends object>(options: LocalStoreOptions<V>): LocalStore<V> {
  // The type requires it; this names the fix for a caller without TypeScript (a no-build page).
  if (typeof options?.signalFactory !== 'function') {
    throw new TypeError(
      "createLocalStore: pass `signalFactory`: `signal` from '@statebloom/view', or " +
        '`plainSignalFactory` for a store you read through subscribe().'
    );
  }
  const ownTable = options.entityTable ?? 'local';
  const initial = createLog<V>({ [ownTable]: options.base ?? {} });
  const createSignal = options.signalFactory;

  // The state, by `rowKey`: each entity's row, and the log of each entity that has writes, conflicts
  // or rejects, which is what the machine works on. Writes read these, never a signal, so
  // `update`/`emit` called inside an `effect`, a `computed` or a `defineView` `state()` neither
  // subscribes it to the store nor reports a top-level signal read (SB203).
  const rows = new Map(initial.base);
  const logs = new Map<string, IntentLog<V>>();
  // The same intents, conflicts and rejects over all entities, in the order they appeared, which
  // the whole `log` lists them in. A `set` of a held key keeps its place.
  const intents = new Map<IntentId, Intent<Partial<V>>>();
  const conflicts = new Map<IntentId, IntentConflict<V>>();
  const rejects = new Map<IntentId, IntentReject<V>>();

  // Each change bumps `version` and writes it to the signals of its readers: the entity's, made
  // when the entity is first read, and the log's, read by `log`, `logAt` and `stepCount`.
  let version = 0;
  const changes: WritableSignal<number> = createSignal(version);
  const entityChanges = new Map<string, WritableSignal<number>>();
  // The whole log, from its first read after a change.
  let whole: IntentLog<V> | undefined;

  function wholeLog(): IntentLog<V> {
    return (whole ??= {
      base: new Map(rows),
      intents: [...intents.values()],
      conflicts: [...conflicts.values()],
      rejects: [...rejects.values()],
    });
  }

  // One entity's log, over its own row only: the machine copies the base it changes.
  function entityLog(key: string): IntentLog<V> {
    const row = rows.get(key);
    return logs.get(key) ?? { ...initial, base: new Map(row && [[key, row]]) };
  }

  // The same for `project`, which only looks its row up and so takes the rows of all entities.
  function view(key: string): IntentLog<V> {
    return { ...(logs.get(key) ?? initial), base: rows };
  }

  // The conflicts whose server row a delete acknowledged since has taken away. Kept by conflict and not by
  // revision: a row made again may start at revision 1, and a conflict about it is not one of these.
  const outlived = new Set<IntentId>();

  const listeners = new Set<(log: IntentLog<V>) => void>();
  // The `createdAt` of the newest intent. Each one is stored above it, whichever entity it is of and whether the
  // writes before it have settled or not: the step history holds those too, and projects them by `createdAt`.
  let clock = 0;

  // The step history time travel reads, kept apart from the live log so that log can let go
  // of settled intents: one cell per appended intent, in append order, holding its latest status, over
  // the base as it stood before the oldest kept step. Each transition is recorded before it is
  // compacted, so a write keeps its last status here after it leaves the live log. `replaced` marks a
  // confirmed step whose change a server row adopted since took the place of: it no longer shows.
  const { historyLimit = Number.POSITIVE_INFINITY } = options;
  checkCount('historyLimit', historyLimit, 0);
  const historyBase = new Map(initial.base);
  const steps = new Map<IntentId, Step<V>>();

  // Bumped by every commit. A listener that writes re-enters `commit`, which notifies every listener
  // with the newer log; the outer loop then stops so no listener's last call carries a superseded log.
  let generation = 0;

  /** Wakes the readers of `cell`. An effect that throws from here costs neither the write nor its other readers. */
  function wake(cell: WritableSignal<number> | undefined): void {
    try {
      cell?.set(version);
    } catch (error) {
      console.error('[store] a reader failed:', error);
    }
  }

  // Keep `next` as the log of the entity `key`, in place of `prev`, and wake its readers.
  function commit(key: string, prev: IntentLog<V>, next: IntentLog<V>): void {
    const mine = ++generation;
    if (next !== prev) {
      replace(intents, prev.intents, next.intents, (it) => it.id);
      replace(conflicts, prev.conflicts, next.conflicts, (it) => it.intentId);
      replace(rejects, prev.rejects, next.rejects, (it) => it.intentId);
      const row = next.base.get(key);
      if (row === undefined) rows.delete(key);
      else rows.set(key, row);
      if (next.intents.length + next.conflicts.length + next.rejects.length === 0) logs.delete(key);
      else logs.set(key, next);
      whole = undefined;
      version += 1;
      // A reader that writes from here re-enters; the later `set` then carries its version.
      wake(entityChanges.get(key));
      wake(changes);
    }
    // oxlint-disable-next-line unicorn/no-useless-spread -- snapshot: one that is added meanwhile is not called
    for (const listener of [...listeners]) {
      if (generation !== mine) return;
      if (!listeners.has(listener)) continue;
      try {
        listener(wholeLog());
      } catch (error) {
        console.error('[store] a listener failed:', error);
      }
    }
  }

  // A call that names no intent of the store changes nothing and still tells the listeners.
  function commitNothing(): void {
    commit('', initial, initial);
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
    let folded = log;
    for (const it of log.intents) {
      if (it.status !== 'confirmed') continue;
      const entry = acknowledged(folded.base.get(entityKey(it)), it);
      if (entry !== undefined) folded = syncBaseBatch(folded, [entry]);
    }
    const collected = new Set(collectGarbage(folded));
    return collected.size === 0
      ? folded
      : { ...folded, intents: folded.intents.filter((it) => !collected.has(it.id)) };
  }

  // Bring the history back within `historyLimit`, one step at a time (rule: `historyLimit`'s doc).
  function trimHistory(): void {
    while (steps.size > historyLimit) {
      const [oldest] = steps.values();
      if (oldest === undefined) return;
      const { status } = oldest.intent;
      let dropped: Step<V> | undefined = oldest;
      if (status === 'queued' || status === 'pending') {
        dropped = [...steps.values()].find((step) => !shows(step));
        if (dropped === undefined) return;
      } else if (shows(oldest)) {
        // Folded as `compact` folds it into the live base.
        const entry = acknowledged(historyBase.get(entityKey(oldest.intent)), oldest.intent);
        if (entry !== undefined) writeOutcome(historyBase, syncOutcome(historyBase, [entry]));
      }
      steps.delete(dropped.intent.id);
    }
  }

  // Record a transition's intents in the history: a new step for `appended`, the latest status for
  // every intent already kept.
  function record(log: IntentLog<V>, appended?: IntentId): void {
    for (const intent of log.intents) {
      const step = steps.get(intent.id);
      if (step !== undefined) step.intent = intent;
      else if (intent.id === appended) steps.set(intent.id, { intent, replaced: false });
    }
    trimHistory();
  }

  // A step's intent as `project` must read it over the history's base. `project` lets a confirmed
  // write go once base has its revision, which holds for a base a server feeds. This tier's acks may
  // repeat or go below the held revision, and the step's change is still not in that base. A replaced one
  // may be above it, when the row was deleted and made again since.
  function overHistoryBase({ intent, replaced }: Step<V>): Intent<Partial<V>> {
    const { serverRevision, status } = intent;
    const held = historyBase.get(entityKey(intent))?.revision;
    if (status !== 'confirmed' || held === undefined || serverRevision === undefined) return intent;
    if (serverRevision > held !== replaced) return intent;
    return { ...intent, serverRevision: replaced ? held : held + 1 };
  }

  // The history as one log, with the live log's conflicts and rejects. Reads the log's signal, so a
  // reactive caller tracks it: every step lands with a commit.
  function history(): IntentLog<V> {
    changes();
    return {
      ...wholeLog(),
      // A copy: the caller keeps the log, and the history's base goes on changing.
      base: new Map(historyBase),
      intents: [...steps.values()].map(overHistoryBase),
    };
  }

  /** `log` over the server row of `conflict`, or as it is when that row may not become the base. */
  function withServerRow(log: IntentLog<V>, conflict: IntentConflict<V>): IntentLog<V> {
    const { entityId, entityTable, intentId, serverRevision, serverValue } = conflict;
    if (outlived.has(intentId)) return log;
    // A custom submit port can report a conflict without a server row: there is none to adopt.
    const row: unknown = serverValue;
    if (typeof row !== 'object' || row === null || Array.isArray(row)) return log;
    // Nor is a row older than the live base's: the history must not take what the live base refuses.
    const isOlder = serverRevision < (log.base.get(entityKey(conflict))?.revision ?? 0);
    return isOlder ? log : syncBase(log, entityTable, entityId, serverValue, serverRevision);
  }

  // An adopted row has no step, so it goes into the history's base too, and `projectionAt(entity,
  // stepCount())` agrees with `project(entity)`.
  function recordAdopted(key: string, adopted: IntentLog<V>): void {
    const row = adopted.base.get(key);
    if (row === undefined) return;
    historyBase.set(key, row);
    for (const step of steps.values()) {
      if (step.intent.status === 'confirmed' && entityKey(step.intent) === key)
        step.replaced = true;
    }
  }

  // Clear a surfaced conflict, first adopting its server row into base when `adopt`. The conflict's
  // rejected intent leaves the history with it, as an acknowledged reject's does.
  function dropConflict(intentId: IntentId, adopt: boolean): void {
    const conflict = conflicts.get(intentId);
    if (conflict === undefined) return;
    const key = entityKey(conflict);
    const prev = entityLog(key);
    const adopted = adopt ? withServerRow(prev, conflict) : prev;
    if (adopted !== prev) recordAdopted(key, adopted);
    const next = clearConflictTx(adopted, intentId);
    outlived.delete(intentId);
    steps.delete(intentId); // it leaves the history as it leaves the live log
    record(next);
    commit(key, prev, next);
  }

  // Defined as a closure (not a `this`-bound method) so it stays correct under destructuring.
  function emit(spec: NewIntent<V>): IntentId {
    // The same contract the synced tier enforces, so an intent recorded here plugs into
    // `createWritePathCoordinator` unchanged: fail at the first tier, with the coordinator's message.
    if (!isSemanticAuditLabel(spec.auditLabel)) {
      throw new Error(
        `intent for ${spec.entityId} has a non-semantic auditLabel: "${spec.auditLabel}"`
      );
    }
    // Every later call names an intent by its id alone, and so does the history.
    if (intents.has(spec.id) || steps.has(spec.id)) {
      throw new Error(`an intent with id ${spec.id} is already in the log or its history`);
    }
    // Before the log changes, so a refused change leaves nothing behind.
    const change = jsonChange(spec.entityId, spec.change);
    const key = rowKey(spec.entityTable, spec.entityId);
    const prev = entityLog(key);
    const createdAt = Math.max(spec.createdAt, clock + 1);
    // A write made on the row of a conflict ("keep mine") goes over that row: with the base left as it was, the
    // ack would give the base's other fields the revision of a row that has other values. The newest of them,
    // since a row that was deleted and made again can come to a revision an older conflict has.
    const { revision = 0 } = prev.base.get(key) ?? {};
    const answered = prev.conflicts.findLast(
      (it) => it.serverRevision === spec.expectedRevision && it.serverRevision > revision
    );
    const over = answered === undefined ? prev : withServerRow(prev, answered);
    const next = submitReleased(appendIntent(over, { ...spec, change, createdAt }));
    if (over !== prev) recordAdopted(key, over);
    clock = createdAt;
    record(next, spec.id);
    commit(key, prev, compact(next));
    return spec.id;
  }

  return {
    get log() {
      changes();
      return wholeLog();
    },

    project(entityId, entityTable = ownTable) {
      const key = rowKey(entityTable, entityId);
      let changed = entityChanges.get(key);
      if (changed === undefined) {
        changed = createSignal(version);
        entityChanges.set(key, changed);
      }
      changed();
      return project(view(key), entityTable, entityId);
    },

    stepCount() {
      changes(); // tracked like every other read: a step lands with the commit that writes the log
      return steps.size;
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

    emit,

    update(entityId, change, meta = {}) {
      const id = meta.id ?? asIntentId(crypto.randomUUID());
      const createdAt = meta.createdAt ?? 0; // `emit` raises it above every earlier one
      // Unpinned: the current projection's revision. For an entity whose only row is a local create
      // that is the first stored revision, 1 (`project`), so the edit is not itself taken for a
      // create; a wholly unknown entity's first write is the create (0).
      const expectedRevision =
        meta.expectedRevision ??
        project(view(rowKey(ownTable, entityId)), ownTable, entityId)?.revision ??
        0;
      return emit({
        id,
        entityTable: ownTable,
        entityId,
        op: expectedRevision === 0 ? 'create' : 'update',
        change,
        expectedRevision,
        auditLabel: meta.auditLabel ?? 'local.update',
        createdAt,
      });
    },

    applyServerResult(intentId, result) {
      const intent = intents.get(intentId);
      if (intent === undefined) return commitNothing();
      const key = entityKey(intent);
      const prev = entityLog(key);
      const next = submitReleased(applyServerResult(prev, intentId, result));
      const settled = findIntent(next, intentId);
      if (settled?.op === 'delete' && settled.status === 'confirmed') {
        // One write of an entity is in flight at a time, so the server reported these before it deleted the row.
        for (const it of prev.conflicts) outlived.add(it.intentId);
      }
      record(next);
      commit(key, prev, compact(next));
    },

    clearConflict(intentId) {
      dropConflict(intentId, false);
    },

    adoptConflict(intentId) {
      dropConflict(intentId, true);
    },

    acknowledgeReject(intentId) {
      const reject = rejects.get(intentId);
      if (reject === undefined) return commitNothing();
      const key = entityKey(reject);
      const prev = entityLog(key);
      steps.delete(intentId); // as in `dropConflict`
      commit(key, prev, acknowledgeRejectTx(prev, intentId));
    },
  };
}
