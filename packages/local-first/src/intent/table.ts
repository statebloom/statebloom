// `intents`, the table that holds the log of the writes made on this device. The library creates and
// upgrades it, as it does `statebloom_meta`: the application's DDL does not declare it, and neither
// the application's schema version nor its DDL hash covers it. A new schema version of the
// application therefore leaves the log alone, and a new column here leaves the synced rows alone.
import type { PgliteEngine } from '../engine.js';
import { SchemaDowngradeError } from '../schema-downgrade.js';
import { CREATE_META_TABLE, INTENTS_VERSION_KEY, readStamp, tableExists } from '../store-meta.js';

export const INTENTS_TABLE = 'intents';

/**
 * One entry per version of the table, each the SQL from the version before it. A new column is a new
 * entry, `ALTER TABLE intents ADD COLUMN …`: nullable or with a default, since rows exist. An entry
 * that was released is never edited.
 *
 * The ids are text. `entity_id` is written in the form the id column of the entity's own table gives
 * it (`createPgliteIntentPersistence`), and `workspace_id` as `canonicalId` does. `status` has no
 * CHECK: a row with a status this version does not know goes to the quarantine when it is read.
 */
export const INTENTS_STEPS: ReadonlyArray<string> = [
  `CREATE TABLE intents (
  id text PRIMARY KEY CHECK (id <> ''),
  entity_table text NOT NULL,
  entity_id text NOT NULL CHECK (entity_id <> ''),
  workspace_id text NOT NULL,
  change jsonb NOT NULL,
  expected_revision bigint NOT NULL,
  audit_label text NOT NULL,
  status text NOT NULL,
  server_revision bigint,
  conflict_snapshot jsonb,
  ts bigint NOT NULL
);`,
];

/**
 * The version of the store's `intents` table, 0 when the library has not created one. Throws
 * `SchemaDowngradeError` when it is higher than `known`: a newer version of this library, and so of
 * the application, wrote the store.
 */
export async function intentsVersion(
  engine: Pick<PgliteEngine, 'query'>,
  known = INTENTS_STEPS.length
): Promise<number> {
  const stamp = (await tableExists(engine, 'statebloom_meta'))
    ? await readStamp(engine, INTENTS_VERSION_KEY)
    : null;
  const version = Number(stamp ?? 0);
  if (version > known) throw new SchemaDowngradeError();
  return version;
}

/**
 * Create `intents`, or bring it to the last of `steps` with its rows kept. Changes nothing in a
 * store whose table is current, or newer (see {@link intentsVersion}). An `intents` table the library
 * did not create makes the statement fail, which leaves that table as it was. `engine` may be a
 * `PgliteTransaction`.
 */
export async function ensureIntentsTable(
  engine: Pick<PgliteEngine, 'exec' | 'query'>,
  steps = INTENTS_STEPS
): Promise<void> {
  const version = await intentsVersion(engine, steps.length);
  if (version === steps.length) return;
  // One `exec` is one transaction in Postgres, so the table and its stamp cannot disagree.
  await engine.exec(
    [
      CREATE_META_TABLE,
      ...steps.slice(version),
      `INSERT INTO statebloom_meta (key, value) VALUES ('${INTENTS_VERSION_KEY}', '${steps.length}')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;`,
    ].join('\n')
  );
}
