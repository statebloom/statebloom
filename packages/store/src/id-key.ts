import type { EntityId } from '@statebloom/core';

/** The {@link idKey} of a UUID: its 32 lower-case hex digits. */
export const UUID_KEY = /^[0-9a-f]{32}$/;

/**
 * An id as revocation compares it: a UUID in any spelling Postgres reads (upper case, without
 * hyphens, in braces) as its 32 lower-case hex digits, any other id unchanged. A uuid column prints
 * the canonical form, while a `change` payload, a text column, the log in memory and the caller keep
 * the one they were given.
 */
export function idKey(id: string): string {
  const hex = id.toLowerCase().replaceAll(/[{}-]/g, '');
  return UUID_KEY.test(hex) ? hex : id;
}

/**
 * An id as a text column of the library stores it: a UUID in any spelling Postgres reads as a uuid
 * column prints it, any other id unchanged. Two spellings of one UUID are then one value.
 */
export function canonicalId(id: string): string {
  const key = idKey(id);
  if (!UUID_KEY.test(key)) return id;
  return key.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

/**
 * An id as an integer column prints it: `08` is `8`. One that is no decimal integer is returned as it is,
 * for the column to judge.
 */
export function integerId(id: string): string {
  return /^\s*[+-]?\d+\s*$/.test(id) ? String(BigInt(id)) : id;
}

/** One key for a row of `table`: ids are compared as {@link idKey}s, and only within their table. */
export function rowKey(table: string, id: string): string {
  return JSON.stringify([table, idKey(id)]);
}

const entityKeys = new WeakMap<object, string>();

/**
 * The {@link rowKey} of the entity a write in the log is of. Every scan of the log compares it, so it
 * is kept with the object, which must never change: not for a spec or a batch a caller passed in.
 */
export function entityKey(of: {
  readonly entityId: EntityId;
  readonly entityTable: string;
}): string {
  let key = entityKeys.get(of);
  if (key === undefined) {
    key = rowKey(of.entityTable, of.entityId);
    entityKeys.set(of, key);
  }
  return key;
}
