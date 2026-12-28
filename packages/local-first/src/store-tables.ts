// Which tables a store holds, and dropping them: those of the current schema, those an earlier
// version of it defined, by the inventory in `statebloom_meta`, and the library's own.
import type { PgliteEngine, PgliteTransaction } from './engine.js';
import { QUARANTINE_TABLE } from './intent/quarantine.js';
import { INTENTS_TABLE } from './intent/table.js';
import { readStamp, SCHEMA_TABLES_KEY, tableExists } from './store-meta.js';

/**
 * The rows of a snapshot that has more than one chunk, until they replace those of its table
 * (`sync/base-table-sink.ts`). It has the columns of that table and exists only while such a batch is
 * applied, so it is in no inventory. One left by a batch that failed or was interrupted is dropped by
 * the next snapshot, a boot, a wipe and a takeover. A revocation drops it too, because it may hold the
 * rows to delete; the batch that was writing it then fails.
 */
export const STAGED_ROWS_TABLE = 'statebloom_staged_rows';

export const DROP_STAGED_ROWS = `DROP TABLE IF EXISTS ${STAGED_ROWS_TABLE};`;

/** The tables the library creates and upgrades itself, which a `ClientSchema` must not declare. */
export const LIBRARY_TABLES = [
  INTENTS_TABLE,
  'statebloom_meta',
  QUARANTINE_TABLE,
  STAGED_ROWS_TABLE,
];

/** `name` as a double-quoted Postgres identifier. */
export function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** `value` as a Postgres string literal (`standard_conforming_strings`, the default, is on). */
export function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * A SQL condition: the store holds a table that is neither the library's nor one of `known`. Only
 * the current schema is searched, which is where the DDL's unqualified names are created.
 */
export function holdsUnknownTable(known: ReadonlyArray<string>): string {
  const names = [...LIBRARY_TABLES, ...known].map(quoteLiteral).join(', ');
  return `EXISTS (SELECT 1 FROM pg_catalog.pg_tables
    WHERE schemaname = current_schema() AND tablename NOT IN (${names}))`;
}

/**
 * The tables `defined` by a schema plus those in the store's inventory. `complete` is false when the
 * store has no inventory and holds a table that neither `defined` nor `accounted` names, which may be
 * one an earlier version of the application left behind.
 */
export async function managedTables(
  engine: Pick<PgliteEngine, 'query'>,
  defined: ReadonlyArray<string>,
  accounted: ReadonlyArray<string> = []
): Promise<{ complete: boolean; tables: ReadonlyArray<string> }> {
  if (
    (await tableExists(engine, 'statebloom_meta')) &&
    (await readStamp(engine, SCHEMA_TABLES_KEY)) !== null
  ) {
    const recorded = await engine.query<{ name: string }>(
      `SELECT jsonb_array_elements_text(value::jsonb) AS name
       FROM statebloom_meta WHERE key = '${SCHEMA_TABLES_KEY}'`
    );
    const tables = new Set([...defined, ...recorded.rows.map((row) => row.name)]);
    return { complete: true, tables: [...tables] };
  }
  const res = await engine.query<{ unknown: boolean }>(
    `SELECT ${holdsUnknownTable([...defined, ...accounted])} AS unknown`
  );
  return { complete: res.rows[0]?.unknown === false, tables: defined };
}

/** Drop `tables`. Each drop is its own small exec (see `splitSchemaBlocks`). */
export async function dropTables(
  engine: Pick<PgliteEngine, 'exec'>,
  tables: ReadonlyArray<string>
): Promise<void> {
  // The names are the ones Postgres stores (`parseTableName`); they are quoted so a case-sensitive
  // name drops the table that was created. CASCADE clears any dependent objects.
  for (const name of tables) {
    await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(name)} CASCADE;`);
  }
}

/**
 * Drop the tables an earlier schema version of the store defined and the current one, whose tables
 * are `defined`, does not, and take their names out of the inventory, for a workspace revocation: a
 * store holds one workspace, so all their rows are its rows. False when a table is left that nothing
 * accounts for (see {@link managedTables}); `accounted` are the ones the host does.
 */
export async function dropRetiredTables(
  tx: PgliteTransaction,
  defined: ReadonlyArray<string>,
  accounted: ReadonlyArray<string>
): Promise<boolean> {
  const { complete, tables } = await managedTables(tx, defined, accounted);
  const retired = tables.filter((name) => !defined.includes(name));
  if (retired.length > 0) {
    await dropTables(tx, retired);
    await tx.query('UPDATE statebloom_meta SET value = $1 WHERE key = $2', [
      JSON.stringify(defined),
      SCHEMA_TABLES_KEY,
    ]);
  }
  return complete;
}
