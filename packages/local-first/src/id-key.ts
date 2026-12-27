/** The {@link idKey} of a UUID: its 32 lower-case hex digits. */
export const UUID_KEY = /^[0-9a-f]{32}$/;

/**
 * An id as eviction compares it: a UUID in any spelling Postgres reads (upper case, without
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

/** One key for a row of `table`: ids are compared as {@link idKey}s, and only within their table. */
export function rowKey(table: string, id: string): string {
  return JSON.stringify([table, idKey(id)]);
}
