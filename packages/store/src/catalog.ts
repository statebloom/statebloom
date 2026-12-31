// What Postgres says of the tables in the database. The boot checks a schema and a table map against it, once
// the tables are created, so that no check has to read column definitions out of the application's SQL.
import type { PgliteTransaction } from './engine.js';

/** A table as the database has it. */
export interface TableFacts {
  readonly columns: ReadonlyArray<string>;
  readonly hasForeignKey: boolean;
  /** The columns of an integer type, which print an id in one way however it was spelled. */
  readonly integers: ReadonlyArray<string>;
  /** The columns that an `ON CONFLICT` can name alone: each has a unique index of its own. */
  readonly keys: ReadonlyArray<string>;
  /** The columns that are NOT NULL. */
  readonly notNull: ReadonlyArray<string>;
  /** The columns that stay NULL in a row that does not set them: no default, and not generated. */
  readonly plain: ReadonlyArray<string>;
}

const READ_TABLES = `SELECT c.relname::text AS name,
  ARRAY(SELECT a.attname::text FROM pg_attribute a
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns,
  ARRAY(SELECT a.attname::text FROM pg_attribute a
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      AND NOT a.atthasdef AND a.attidentity = '') AS plain,
  ARRAY(SELECT a.attname::text FROM pg_attribute a
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attnotnull) AS "notNull",
  ARRAY(SELECT a.attname::text FROM pg_attribute a
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      AND a.atttypid IN ('int2'::regtype, 'int4'::regtype, 'int8'::regtype)) AS integers,
  ARRAY(SELECT a.attname::text FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
    WHERE i.indrelid = c.oid AND i.indisunique AND i.indimmediate AND i.indpred IS NULL
      AND i.indnkeyatts = 1) AS keys,
  EXISTS (SELECT FROM pg_constraint f WHERE f.conrelid = c.oid AND f.contype = 'f') AS "hasForeignKey"
FROM pg_class c
WHERE c.relkind IN ('r', 'p') AND c.relnamespace <> 'pg_catalog'::regnamespace
  AND pg_table_is_visible(c.oid)`;

/** The tables that a query reaches by their bare name, without Postgres's own. */
export async function readTables(
  db: Pick<PgliteTransaction, 'query'>
): Promise<ReadonlyMap<string, TableFacts>> {
  const { rows } = await db.query<TableFacts & { readonly name: string }>(READ_TABLES);
  return new Map(rows.map((row) => [row.name, row]));
}
