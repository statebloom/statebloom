// Conflict resolution surface for the write path. When a pending intent is rejected because its
// `expectedRevision` is stale (invariant I4), the machine records an IntentConflict; this module
// turns that raw record into a structured view to show (the fields that actually diverge
// and the revision gap) and ties it back to the one error taxonomy (`ConflictError` in
// @statebloom/core). Pure: no DOM, no IO. The change is never silently applied; the user (or a
// policy) decides from this view.

import type { IntentOp } from '@statebloom/boundaries';
import { conflictError, type ConflictError, type EntityId, type IntentId } from '@statebloom/core';
import { entityKey, rowKey } from '../id-key.js';
import type { IntentConflict, IntentLog } from './machine.js';

/** One field the rejected intent would have changed, with attempted vs. authoritative value. */
export interface FieldConflict<V> {
  /** The value the intent tried to set (absent if the key was not in the change). */
  readonly attempted: Partial<V>[keyof V];
  /** The authoritative value currently on the server. */
  readonly current: V[keyof V];
  readonly field: keyof V & string;
}

/** What {@link describeConflict} returns: one conflict to show, with the fields that differ and the revision gap. */
export interface ConflictView<V> {
  /**
   * The intent's whole change: write it again at `serverRevision`, with `intentId` as the `conflictIntentId` of
   * the new write, to keep it over the server's row.
   */
  readonly change: Partial<V>;
  readonly entityId: EntityId;
  /** The matching taxonomy member, for traces/inspector and exhaustive handling. */
  readonly error: ConflictError;
  readonly expectedRevision: number;
  /** Only the fields whose attempted value differs from the current authoritative value. None for a delete. */
  readonly fields: ReadonlyArray<FieldConflict<V>>;
  readonly intentId: IntentId;
  /** What the write does. To keep a `delete` over the server's row, delete it again at `serverRevision`. */
  readonly op: IntentOp;
  /**
   * How far the server advanced past the base the intent was computed against. 0 when a write was held back
   * because its create was refused or dropped, and the server's row with its id has revision 1 as well.
   */
  readonly revisionGap: number;
  readonly serverRevision: number;
}

/**
 * Turn a recorded conflict into a view to show. It changes nothing: `clearConflict` of the store removes the
 * conflict once the user has decided. It diffs the intent's attempted change
 * against the authoritative server value (keeping only fields that actually diverge) and
 * computes the revision gap. A field set to the value the server already holds is not a conflict:
 * arrays and objects are compared by what they hold, whatever the order of an object's keys.
 */
export function describeConflict<V extends object>(conflict: IntentConflict<V>): ConflictView<V> {
  const fields: Array<FieldConflict<V>> = [];
  for (const field of Object.keys(conflict.change) as Array<keyof V & string>) {
    const attempted = conflict.change[field];
    // A persisted conflict may hold no server value; every field of it then reads as absent.
    const current = (conflict.serverValue as V | null | undefined)?.[field] as V[typeof field];
    if (!sameJson(attempted, current)) fields.push({ field, attempted, current });
  }
  return {
    change: conflict.change,
    intentId: conflict.intentId,
    entityId: conflict.entityId,
    op: conflict.op,
    expectedRevision: conflict.expectedRevision,
    serverRevision: conflict.serverRevision,
    revisionGap: conflict.serverRevision - conflict.expectedRevision,
    fields,
    error: conflictError(conflict.entityId, conflict.expectedRevision, conflict.serverRevision),
  };
}

/** Whether two JSON values are equal. `jsonb` does not keep key order, so it does not count. */
function sameJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const entries = Object.entries(a);
  return (
    entries.length === Object.keys(b).length &&
    entries.every(
      ([key, value]) =>
        Object.hasOwn(b, key) && sameJson(value, (b as Record<string, unknown>)[key])
    )
  );
}

/**
 * All recorded conflicts in the log, as views (most-recent order preserved). `WritePathCoordinator.listConflicts`
 * returns the conflicts themselves: put each through {@link describeConflict}.
 */
export function listConflicts<V extends object>(log: IntentLog<V>): ReadonlyArray<ConflictView<V>> {
  return log.conflicts.map((c) => describeConflict(c));
}

/** True iff the entity has at least one unresolved conflict on record. */
export function hasConflict<V extends object>(
  log: IntentLog<V>,
  entityTable: string,
  entityId: EntityId
): boolean {
  const key = rowKey(entityTable, entityId);
  return log.conflicts.some((c) => entityKey(c) === key);
}
