// Apart from `intent/json-change.ts`, which a page that uses `createSyncedStore` alone does not load.

/**
 * Whether `value` is a plain object, of this realm or another: it has no prototype above `Object.prototype`. An
 * array, a `Map`, a `Date` and a class instance do.
 */
export function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as object | null;
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}
