// The SyncSink that writes the sync feed's rows into the store tables an overlay reads as its base.
// Each upsert is guarded by the row's revision, so a row older than the stored one never replaces
// it, the rule the coordinator applies to its own base (`syncOutcome` in intent/machine.ts).
// Identifiers are quoted and every value is a bound parameter.
import type { PgliteEngine, PgliteTransaction } from '../engine.js';
import type { RowChange, TransactionalSyncSink } from './sync-source.js';

/** One store table a {@link createBaseTableSink} writes. */
export interface BaseTableSinkEntry {
  /**
   * The columns written from each upserted row besides `idColumn` and `revisionColumn`. A column
   * the row does not carry is written as NULL, so list only what the feed delivers.
   */
  columns: ReadonlyArray<string>;
  /**
   * The table's key column, which must be its primary key or carry a unique constraint. Match
   * `SyncBackSinkOptions.idColumn`. Default `'id'`.
   */
  idColumn?: string;
  /** The table's revision column. Match `SyncBackSinkOptions.revisionColumn`. Default `'revision'`. */
  revisionColumn?: string;
  table: string;
}

interface TableStatements {
  clear: string;
  /** Every column an upsert binds, in parameter order: the key, the revision, then `columns`. */
  columns: ReadonlyArray<string>;
  idColumn: string;
  remove: string;
  revisionColumn: string;
  upsert: string;
}

/** `name` as a double-quoted Postgres identifier. */
function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function tableStatements(entry: BaseTableSinkEntry): TableStatements {
  const idColumn = entry.idColumn ?? 'id';
  const revisionColumn = entry.revisionColumn ?? 'revision';
  const columns = [idColumn, revisionColumn, ...entry.columns];
  const table = quoteIdent(entry.table);
  const id = quoteIdent(idColumn);
  const revision = quoteIdent(revisionColumn);
  const assignments = columns
    .slice(1)
    .map((column) => `${quoteIdent(column)} = EXCLUDED.${quoteIdent(column)}`);
  return {
    clear: `DELETE FROM ${table}`,
    columns,
    idColumn,
    remove: `DELETE FROM ${table} WHERE ${id} = $1`,
    revisionColumn,
    upsert:
      `INSERT INTO ${table} (${columns.map(quoteIdent).join(', ')}) ` +
      `VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')}) ` +
      `ON CONFLICT (${id}) DO UPDATE SET ${assignments.join(', ')} ` +
      `WHERE ${table}.${revision} <= EXCLUDED.${revision}`,
  };
}

async function applyChange(
  tx: PgliteTransaction,
  table: string,
  statements: TableStatements,
  change: RowChange
): Promise<void> {
  switch (change.op) {
    case 'upsert': {
      const revision = change.row[statements.revisionColumn];
      // The coordinator throws on such a row after this sink has written it. Refusing it here
      // rolls the batch back before either base changes.
      if (typeof revision !== 'number' || !Number.isFinite(revision) || revision < 1) {
        throw new Error(
          `[base-table-sink] an upsert for "${table}" has no numeric "${statements.revisionColumn}" of 1 or more; revisions start at 1, 0 means no row yet`
        );
      }
      await tx.query(
        statements.upsert,
        statements.columns.map((column) => change.row[column] ?? null)
      );
      return;
    }
    case 'delete':
      await tx.query(statements.remove, [change.key[statements.idColumn]]);
      return;
    case 'reset':
      await tx.query(statements.clear);
      return;
    case 'snapshot-end':
      return;
  }
}

/**
 * A SyncSink that writes the sync feed's rows into the listed store tables, in order, one
 * transaction per batch: the batch is applied whole; any statement throwing rolls back the entire batch.
 *
 * - `upsert` inserts the row, or replaces the stored one when the incoming revision is not lower
 *   than the stored revision. A lower revision is a row the feed delivered late (a replay, or a
 *   snapshot applied after a newer change) and is ignored. An equal revision is the same server
 *   row delivered again and is written again, which leaves the table as it was; the coordinator
 *   also replaces its base row on an equal revision, so the two bases hold the same value.
 * - `delete` removes the row with the change's key, whatever its revision.
 * - `reset` empties the table; the rows after it are the new snapshot.
 * - `snapshot-end` writes nothing: the table already holds the snapshot's rows.
 *
 * An upsert whose revision is not a number of at least 1 throws, so nothing of its batch is
 * written. A batch for a table not listed throws, so the feed's rows are never dropped unseen.
 *
 * Wrap it in `createSyncBackSink` (or `createSyncBackSinks`) for an overlaid table: the batch and
 * the intents it collects are then written in one transaction, and the coordinator adopts the batch
 * once that is stored. A failure leaves the table, `intents` and the coordinator as they were. The
 * coordinator applies the same revision, delete and reset rules to the same batch.
 */
export function createBaseTableSink(
  engine: Pick<PgliteEngine, 'transaction'>,
  entries: ReadonlyArray<BaseTableSinkEntry>
): TransactionalSyncSink {
  const byTable = new Map(entries.map((entry) => [entry.table, tableStatements(entry)]));
  async function write(
    table: string,
    changes: ReadonlyArray<RowChange>,
    also?: (tx: PgliteTransaction) => Promise<void>
  ): Promise<void> {
    const statements = byTable.get(table);
    if (statements === undefined) {
      throw new Error(`[base-table-sink] no entry for table "${table}"`);
    }
    if (changes.length === 0 && also === undefined) return;
    await engine.transaction(async (tx) => {
      for (const change of changes) await applyChange(tx, table, statements, change);
      await also?.(tx);
    });
  }
  return {
    applyChanges: (table, changes) => write(table, changes),
    applyChangesWith: write,
  };
}
