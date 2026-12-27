// The SyncSink that writes the sync feed's rows into the store tables an overlay reads as its base.
// Each upsert is guarded by the row's revision, so a row older than the stored one never replaces
// it, the rule the coordinator applies to its own base (`syncOutcome` in intent/machine.ts).
// Identifiers are quoted and every value is a bound parameter.
//
// A large batch is written in chunks, one transaction each, since the engine runs nothing else during a
// transaction. A snapshot must not show half done, now or after a crash: with more than one chunk of
// rows, they go to a table beside the store's own, and one last transaction replaces the rows.
import type { PgliteEngine, PgliteTransaction } from '../engine.js';
import { DROP_STAGED_ROWS, quoteIdent, STAGED_ROWS_TABLE } from '../store-tables.js';
import type { ChunkedSyncSink, RowChange, SyncChunk } from './sync-source.js';

/**
 * The rows of a sync batch that go in one transaction. A write waits for one chunk at most, so fewer
 * rows make a click faster. But each transaction flushes storage twice (at its start by PGlite, after
 * its commit by the engine), and a flush looks through every file of the store however little changed.
 * With 2,000 a snapshot of 50,000 rows is 26 transactions and 52 flushes, which is one flush for about
 * 1,000 row statements; in one transaction it was 2 flushes and held up a write for all 50,000.
 */
export const SYNC_CHUNK_ROWS = 2000;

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
  /** Creates {@link STAGED_ROWS_TABLE} for this table, empty: its columns, without its constraints. */
  createStaged: string;
  idColumn: string;
  remove: string;
  /** Puts the staged rows in the place of the table's own. */
  replace: string;
  revisionColumn: string;
  upsert: string;
}

function tableStatements(entry: BaseTableSinkEntry): TableStatements {
  const idColumn = entry.idColumn ?? 'id';
  const revisionColumn = entry.revisionColumn ?? 'revision';
  const columns = [idColumn, revisionColumn, ...entry.columns];
  const table = quoteIdent(entry.table);
  const id = quoteIdent(idColumn);
  const revision = quoteIdent(revisionColumn);
  const names = columns.map(quoteIdent).join(', ');
  const assignments = columns
    .slice(1)
    .map((column) => `${quoteIdent(column)} = EXCLUDED.${quoteIdent(column)}`);
  return {
    clear: `DELETE FROM ${table}`,
    createStaged: `${DROP_STAGED_ROWS}
      CREATE TABLE ${STAGED_ROWS_TABLE} AS SELECT ${names} FROM ${table} WITH NO DATA;
      ALTER TABLE ${STAGED_ROWS_TABLE} ADD PRIMARY KEY (${id});`,
    columns,
    idColumn,
    remove: `DELETE FROM ${table} WHERE ${id} = $1`,
    replace: `DELETE FROM ${table};
      INSERT INTO ${table} (${names}) SELECT ${names} FROM ${STAGED_ROWS_TABLE};
      ${DROP_STAGED_ROWS}`,
    revisionColumn,
    upsert:
      `INSERT INTO ${table} (${names}) ` +
      `VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')}) ` +
      `ON CONFLICT (${id}) DO UPDATE SET ${assignments.join(', ')} ` +
      `WHERE ${table}.${revision} <= EXCLUDED.${revision}`,
  };
}

/** Throws for an upsert whose revision the coordinator would refuse, before anything is written. */
function checkRevisions(
  table: string,
  { revisionColumn }: TableStatements,
  changes: ReadonlyArray<RowChange>
): void {
  for (const change of changes) {
    if (change.op !== 'upsert') continue;
    const revision = change.row[revisionColumn];
    if (typeof revision !== 'number' || !Number.isFinite(revision) || revision < 1) {
      throw new Error(
        `[base-table-sink] an upsert for "${table}" has no numeric "${revisionColumn}" of 1 or more; revisions start at 1, 0 means no row yet`
      );
    }
  }
}

async function applyChange(
  tx: PgliteTransaction,
  statements: TableStatements,
  change: RowChange
): Promise<void> {
  switch (change.op) {
    case 'upsert':
      await tx.query(
        statements.upsert,
        statements.columns.map((column) => change.row[column] ?? null)
      );
      return;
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
 * A SyncSink that writes the sync feed's rows into the listed store tables, in order, in transactions of
 * at most {@link SYNC_CHUNK_ROWS} rows. A batch with no more rows than that is applied whole or not at
 * all. Of a larger one, the chunks before one that fails stay, `applyChanges` rejects, and the same batch
 * delivered again gives the same table.
 *
 * - `upsert` inserts the row, or replaces the stored one when the incoming revision is not lower
 *   than the stored revision. A lower revision is a row the feed delivered late (a replay, or a
 *   snapshot applied after a newer change) and is ignored. An equal revision is the same server
 *   row delivered again and is written again, which leaves the table as it was; the coordinator
 *   also replaces its base row on an equal revision, so the two bases hold the same value.
 * - `delete` removes the row with the change's key, whatever its revision.
 * - `reset` empties the table; the rows after it are the new snapshot. The table goes from its old rows
 *   to those of the batch in one transaction, however many there are: at the `snapshot-end`, or at the
 *   end of a batch without one. More than one chunk of them waits in a table of the library's own,
 *   `statebloom_staged_rows`, until then.
 * - `snapshot-end` writes no row.
 *
 * An upsert whose revision is not a number of at least 1 throws, so nothing of its batch is
 * written. A batch for a table not listed throws, so the feed's rows are never dropped unseen.
 *
 * Wrap it in `createSyncBackSink` (or `createSyncBackSinks`) for an overlaid table: each chunk and
 * the intents it collects are then written in one transaction, and the coordinator adopts the chunk
 * once that is stored. A chunk that fails leaves the table, `intents` and the coordinator as they were.
 * The coordinator applies the same revision, delete and reset rules to the same chunk.
 *
 * `chunkRows` is for a test, which can have several chunks without thousands of rows.
 */
export function createBaseTableSink(
  engine: Pick<PgliteEngine, 'transaction'>,
  entries: ReadonlyArray<BaseTableSinkEntry>,
  { chunkRows = SYNC_CHUNK_ROWS }: { readonly chunkRows?: number } = {}
): ChunkedSyncSink {
  const byTable = new Map(
    entries.map((entry) => [
      entry.table,
      {
        own: tableStatements(entry),
        staged: tableStatements({ ...entry, table: STAGED_ROWS_TABLE }),
      },
    ])
  );
  function statementsOf(table: string) {
    const statements = byTable.get(table);
    if (statements === undefined) {
      throw new Error(`[base-table-sink] no entry for table "${table}"`);
    }
    return statements;
  }

  async function write(
    statements: TableStatements,
    changes: ReadonlyArray<RowChange>,
    also?: (tx: PgliteTransaction) => Promise<void>
  ): Promise<void> {
    if (changes.length === 0 && also === undefined) return;
    await engine.transaction(async (tx) => {
      for (const change of changes) await applyChange(tx, statements, change);
      await also?.(tx);
    });
  }

  /** The chunks of a batch, each made once the one before it is stored. */
  function* split(table: string, changes: ReadonlyArray<RowChange>): Generator<SyncChunk> {
    const { own, staged } = statementsOf(table);
    checkRevisions(table, own, changes);
    // A `reset` empties the table, so nothing before the last one is worth writing.
    const reset = changes.findLastIndex((change) => change.op === 'reset');
    let from = Math.max(0, reset);
    let snapshotEnd = from;
    if (reset >= 0) {
      const marker = changes.findIndex((it, index) => index > reset && it.op === 'snapshot-end');
      const rowsEnd = marker < 0 ? changes.length : marker;
      snapshotEnd = marker < 0 ? rowsEnd : marker + 1;
      const first = reset + 1;
      if (rowsEnd - first > chunkRows) {
        for (let at = first; at < rowsEnd; at += chunkRows) {
          const rows = changes.slice(at, Math.min(at + chunkRows, rowsEnd));
          yield {
            adopts: undefined,
            store: () =>
              engine.transaction(async (tx) => {
                if (at === first) await tx.exec(own.createStaged);
                for (const change of rows) await applyChange(tx, staged, change);
              }),
          };
        }
        yield {
          adopts: changes.slice(reset, snapshotEnd),
          store: (also) =>
            engine.transaction(async (tx) => {
              await tx.exec(own.replace);
              await also?.(tx);
            }),
        };
        from = snapshotEnd;
        if (from === changes.length) return;
      }
    }
    // An empty batch is a chunk too, for what the caller writes with it.
    do {
      const to = Math.max(from + chunkRows, snapshotEnd); // a small snapshot is not cut
      const adopts = changes.slice(from, to);
      yield { adopts, store: (also) => write(own, adopts, also) };
      from = to;
    } while (from < changes.length);
  }

  // Two batches at once would mix their chunks, and share the staged rows.
  let tail: Promise<void> = Promise.resolve();
  const applyInChunks: ChunkedSyncSink['applyInChunks'] = (table, changes, run, betweenChunks) => {
    const applied = tail.then(async () => {
      let isFirst = true;
      for (const chunk of split(table, changes)) {
        if (!isFirst) await betweenChunks?.();
        isFirst = false;
        await run(chunk);
      }
    });
    tail = applied.catch(() => {});
    return applied;
  };
  return {
    applyChanges: (table, changes, betweenChunks) =>
      applyInChunks(table, changes, (chunk) => chunk.store(), betweenChunks),
    async applyChangesWith(table, changes, also) {
      const { own } = statementsOf(table);
      checkRevisions(table, own, changes);
      await write(own, changes, also);
    },
    applyInChunks,
  };
}
