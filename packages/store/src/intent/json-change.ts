// What a write's `change` may hold. The log in memory keeps the change and `statebloom_intents` stores it as
// JSON, so it must read back from JSON as the value the log holds.

import type { EntityId } from '@statebloom/core';

/** Thrown inside {@link copy}; {@link jsonChange} names the field. */
const UNSTORABLE = Symbol('unstorable');

function copy(value: unknown, ancestors: Set<object>): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw UNSTORABLE;
    return value === 0 ? 0 : value; // JSON writes -0 as 0
  }
  if (typeof value !== 'object' || ancestors.has(value)) throw UNSTORABLE;
  if ('toJSON' in value && typeof value.toJSON === 'function') throw UNSTORABLE;
  ancestors.add(value);
  let result: unknown;
  if (Array.isArray(value)) {
    // `Array.from` visits holes, which read as `undefined` and are refused like it.
    result = Array.from(value, (item) => copy(item, ancestors));
  } else {
    if (!isRecord(value)) throw UNSTORABLE;
    result = copyRecord(value, ancestors);
  }
  ancestors.delete(value);
  return result;
}

/**
 * A plain object, of this realm or another, has no prototype above `Object.prototype`; a `Map`, a
 * `Date` or a class instance does. JSON drops symbol keys, which matters only for an enumerable
 * one: a store proxy (Solid's, for one) keeps non-enumerable ones on the objects it wraps.
 */
function isRecord(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as object | null;
  return (
    (prototype === null || Object.getPrototypeOf(prototype) === null) &&
    !Object.getOwnPropertySymbols(value).some((key) =>
      Object.prototype.propertyIsEnumerable.call(value, key)
    )
  );
}

function copyRecord(record: object, ancestors: Set<object>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).flatMap(([key, value]) =>
      value === undefined ? [] : [[key, copy(value, ancestors)]]
    )
  );
}

/**
 * The copy of `change` that reads the same in memory and after a round trip through JSON: keys
 * holding `undefined` are dropped and `-0` is `0`, at any depth. It shares nothing with `change`,
 * so mutating that afterwards does not reach the log.
 *
 * @throws Error when JSON cannot round-trip a value of it: a non-finite number, `undefined` or a
 * hole in an array, a function, symbol or bigint, an enumerable symbol key, a `toJSON` method, a
 * cycle, or an object that is not a plain object or array (a `Date`, `Map`, `Set` or class
 * instance, for example). `change` itself must be a plain object.
 */
export function jsonChange<T extends object>(entityId: EntityId, change: T): T {
  if (!isRecord(change) || ('toJSON' in change && typeof change.toJSON === 'function')) {
    throw new Error(`intent for ${entityId} has a change JSON cannot store`);
  }
  const ancestors = new Set<object>([change]);
  return Object.fromEntries(
    Object.entries(change).flatMap(([field, value]) => {
      if (value === undefined) return [];
      try {
        return [[field, copy(value, ancestors)]];
      } catch (error) {
        if (error !== UNSTORABLE) throw error;
        throw new Error(
          `intent for ${entityId} has a change JSON cannot store, at field "${field}"`
        );
      }
    })
  ) as T;
}
