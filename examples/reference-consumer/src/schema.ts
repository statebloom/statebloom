import type { ClientSchema } from '@statebloom/local-first';
// The reference consumer's own client DDL, handed to the kernel at boot (the schema is an injected
// parameter, so the kernel carries no app tables). It holds the app's domain tables only: here a
// single `bookmarks` table for a hypothetical bookmark manager ("Marks"), the non-task entity whose
// full descriptor → projection → overlay → mutation path this example exercises. The kernel creates
// its own tables, `intents` (the write-path log) among them, and refuses a schema that declares
// one.
//
// Formatted as blank-line-separated per-table blocks so the kernel loader splits it into small,
// crash-safe execs (see splitSchemaBlocks / partitionSchemaDdl in @statebloom/local-first's schema-loader).
const REFERENCE_SCHEMA_SQL = `-- reference-consumer client schema

CREATE TABLE bookmarks (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  folder_id uuid NOT NULL,
  title text NOT NULL,
  url text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  revision integer NOT NULL DEFAULT 0,
  deleted_at timestamptz
);
CREATE INDEX bookmarks_workspace_folder_idx ON bookmarks (workspace_id, folder_id);
`;

/**
 * The reference consumer's own schema. `entities` names each table the app writes to, with its id
 * column. The kernel stamps the version with the DDL and compares it on boot, so it is bumped here,
 * with `REFERENCE_SCHEMA_SQL`, never in the kernel.
 */
export const REFERENCE_SCHEMA = {
  entities: { bookmarks: 'id' },
  sql: REFERENCE_SCHEMA_SQL,
  version: 1,
} satisfies ClientSchema;

/** The tables an intent of this app may be for. */
export type ReferenceTable = keyof typeof REFERENCE_SCHEMA.entities;
