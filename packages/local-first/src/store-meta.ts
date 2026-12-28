// `statebloom_meta`, the library's key-value table in a store: the schema version and DDL hash
// stamps, the table inventory (`schema-loader.ts`), the version of the `intents` table
// (`intent/table.ts`), the owner and workspace stamps, the records of revocations under way (`revocation.ts`) and the
// last contact of a store with an offline limit (`offline-limit.ts`). The library creates it; it is not
// part of the application's DDL.
import type { PgliteEngine } from './engine.js';

export const SCHEMA_VERSION_KEY = 'schema_version';
export const DDL_HASH_KEY = 'ddl_hash';
// The user the store belongs to. Not part of the schema stamp: a stale-schema discard keeps it.
export const OWNER_KEY = 'owner_user_id';
// The workspace of that user the store holds, as `canonicalId` spells it. Kept like the owner. Absent in
// a store whose last boot was by a build that did not record it.
export const WORKSPACE_KEY = 'workspace_id';
// A JSON array naming every table any schema version of this store defined. Absent when the store
// held a table no known schema accounts for, so the list could not be complete.
export const SCHEMA_TABLES_KEY = 'schema_tables';
// The version of the library's own `intents` table, which the schema stamp does not cover.
export const INTENTS_VERSION_KEY = 'intents_version';
export const CREATE_META_TABLE =
  'CREATE TABLE IF NOT EXISTS statebloom_meta (key text PRIMARY KEY, value text NOT NULL);';

/**
 * Whether the table `name` (an unquoted identifier) exists. Probing a table by querying it fails on
 * an absent one, and inside a transaction that failure aborts the whole transaction, so this asks
 * the catalog instead.
 */
export async function tableExists(
  engine: Pick<PgliteEngine, 'query'>,
  name: string
): Promise<boolean> {
  const res = await engine.query<{ present: boolean }>(
    'SELECT to_regclass($1) IS NOT NULL AS present',
    [name]
  );
  return res.rows[0]?.present === true;
}

/** The value stamped under `key`, or null when there is none. `statebloom_meta` must exist. */
export async function readStamp(
  engine: Pick<PgliteEngine, 'query'>,
  key: string
): Promise<string | null> {
  const res = await engine.query<{ value: string }>(
    `SELECT value FROM statebloom_meta WHERE key = '${key}'`
  );
  return res.rows[0]?.value ?? null;
}

/** The stamped schema version, or null when the store has no stamp or no `statebloom_meta`. */
export async function readSchemaVersion(
  engine: Pick<PgliteEngine, 'query'>
): Promise<number | null> {
  if (!(await tableExists(engine, 'statebloom_meta'))) return null;
  const value = await readStamp(engine, SCHEMA_VERSION_KEY);
  return value === null ? null : Number(value);
}
