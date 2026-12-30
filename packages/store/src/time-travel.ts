// Time-travel over the append-only intent log. `project()` (./intent/machine.ts) is a pure function
// of `(log, entityTable, entityId)`: it holds no hidden state of its own and reconciles whatever
// `log.base`/`log.intents` it is handed. Reconstructing "what did entity X look like after the Nth
// mutation" therefore needs no snapshots, no replay engine, and no new reconciliation rule: truncate
// `intents` to its first `N` entries and hand the result to the existing `project`. This module is
// that truncation, a step count so a devtools panel knows its back/forward bounds, and a one-call
// convenience that composes the two for the common single-entity case.
import type { EntityId } from '@statebloom/core';
import { project, type IntentLog, type ProjectedEntity } from './intent/machine.js';

/** Total number of steps recorded in `log`: one step per appended intent, in `createdAt`-monotonic
 *  order. A time-travel panel's `currentStep` ranges over `[0, stepCount(log)]` inclusive: `0` is
 *  "nothing applied yet" (pure `base`), `stepCount(log)` is "every recorded intent applied". */
export function stepCount<V extends object>(log: IntentLog<V>): number {
  return log.intents.length;
}

/**
 * Return `log` as it stood after exactly `step` intents had been appended: `intents` truncated to
 * its first `step` entries (in existing array order, which `createIntent` keeps
 * `createdAt`-monotonic), `base` and `conflicts` unchanged. `step` is clamped to `[0, log.intents.length]`
 * so an out-of-range value (e.g. a stale slider position after the log grows or shrinks) degrades to
 * the nearest valid step instead of throwing. Pure: `log` itself is never mutated.
 *
 * Feed the result into `project(logAtStep(log, step), entityTable, entityId)` to get that entity's
 * reconciled value as of step `step`; this composition is the whole time-travel mechanism.
 */
export function logAtStep<V extends object>(log: IntentLog<V>, step: number): IntentLog<V> {
  const clamped = Math.min(Math.max(step, 0), log.intents.length);
  return {
    base: log.base,
    intents: log.intents.slice(0, clamped),
    conflicts: log.conflicts,
    rejects: log.rejects,
  };
}

/** Convenience: `project(logAtStep(log, step), entityTable, entityId)` in one call, for call sites that
 *  only need a single entity's projection at a single step (a panel projecting several entities at once
 *  should call `logAtStep` once and `project` per entity instead, to avoid re-slicing per entity). */
export function projectionAtStep<V extends object>(
  log: IntentLog<V>,
  entityTable: string,
  entityId: EntityId,
  step: number
): ProjectedEntity<V> | undefined {
  return project(logAtStep(log, step), entityTable, entityId);
}
