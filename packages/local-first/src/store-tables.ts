// The library's own tables, and how a name or a value is written in SQL.
import { INTENTS_TABLE } from './intent/table.js';

/**
 * The rows of a snapshot that has more than one chunk, until they replace those of its table
 * (`sync/base-table-sink.ts`). It has the columns of that table and exists only while such a batch is
 * applied. One left by a batch that failed is dropped by the next snapshot. A revocation drops it too,
 * because it may hold the rows to delete; the batch that was writing it then fails.
 */
export const STAGED_ROWS_TABLE = 'statebloom_staged_rows';

export const DROP_STAGED_ROWS = `DROP TABLE IF EXISTS ${STAGED_ROWS_TABLE};`;

/** The tables the library creates itself, which a `ClientSchema` must not declare. */
export const LIBRARY_TABLES = [INTENTS_TABLE, STAGED_ROWS_TABLE];

/** `name` as a double-quoted Postgres identifier. */
export function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** `value` as a Postgres string literal (`standard_conforming_strings`, the default, is on). */
export function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}
