// `statebloom_intents`, the table that holds the log of the writes made on this page. The library creates it: the
// application's DDL does not declare it.
export const INTENTS_TABLE = 'statebloom_intents';

/**
 * The ids are text. `entity_id` is written in the form the id column of the entity's own table gives
 * it (`createPgliteIntentPersistence`), and `workspace_id` as `canonicalId` does.
 */
export const CREATE_INTENTS_TABLE = `CREATE TABLE IF NOT EXISTS ${INTENTS_TABLE} (
  id text PRIMARY KEY CHECK (id <> ''),
  entity_table text NOT NULL,
  entity_id text NOT NULL CHECK (entity_id <> ''),
  workspace_id text NOT NULL,
  op text NOT NULL,
  change jsonb NOT NULL,
  expected_revision bigint NOT NULL,
  audit_label text NOT NULL,
  status text NOT NULL,
  server_revision bigint,
  conflict_snapshot jsonb,
  created_at bigint NOT NULL
);`;
