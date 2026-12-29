// The SyncSink that writes the sync feed's rows into the store tables an overlay reads as its base.
// Each upsert is guarded by the row's revision, so a row older than the stored one never replaces
// it, the rule the coordinator applies to its own base (`syncOutcome` in intent/machine.ts).
// Identifiers are quoted and every value is a bound parameter.
//
// A large batch is written in chunks, one transaction each, since the engine runs nothing else during a
// transaction. A snapshot must not show half done: with more than one chunk of
// rows, they go to a table beside the store's own, and one last transaction replaces the rows. No query
// reads that table, so its rows are written many to a statement, as they come. The last transaction works
// out what is left of them.
import type { PgliteEngine, PgliteTransaction } from '../engine.js';
import { DROP_STAGED_ROWS, quoteIdent, STAGED_ROWS_TABLE } from '../store-tables.js';
import type { ChunkedSyncSink, RowChange, SyncChunk } from './sync-source.js';

/**
 * The rows of a sync batch that go in one transaction. A write waits for one chunk at most, so fewer
 * rows make a click faster and a batch slower: a snapshot of 50,000 rows is 26 transactions.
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

/** How many parameters one statement may have: the protocol counts them in 16 bits. */
const MAX_PARAMETERS = 65_535;

/** The column of {@link STAGED_ROWS_TABLE} that holds the order in which the changes came. */
const STAGED_ORDER = 'statebloom_order';

export interface TableStatements {
  clear: string;
  /** Every column an upsert binds, in parameter order: the key, the revision, then `columns`. */
  columns: ReadonlyArray<string>;
  /**
   * Creates {@link STAGED_ROWS_TABLE} for this table, empty: its columns, without its constraints, and
   * {@link STAGED_ORDER}.
   */
  createStaged: string;
  idColumn: string;
  remove: string;
  /**
   * Puts what the staged changes add up to in the place of the table's own rows: of each key, the row with
   * the highest revision, the later one of two that are equal, unless a delete came after it.
   */
  replace: string;
  revisionColumn: string;
  /** Writes `rows` changes to {@link STAGED_ROWS_TABLE}, each as {@link stagedValues} gives it. */
  stage: (rows: number) => string;
  upsert: string;
}

/** Spike (#1019): what of the sink depends on the SQL dialect. */
export interface SinkDialect {
  /** `value` as the column stores it; throws for one its type does not take. */
  encode(table: string, column: string, value: unknown): unknown;
  readonly maxParameters: number;
  statements(entry: BaseTableSinkEntry): TableStatements;
}

function tableStatements(entry: BaseTableSinkEntry): TableStatements {
  const idColumn = entry.idColumn ?? 'id';
  const revisionColumn = entry.revisionColumn ?? 'revision';
  const columns = [idColumn, revisionColumn, ...entry.columns];
  const table = quoteIdent(entry.table);
  const id = quoteIdent(idColumn);
  const revision = quoteIdent(revisionColumn);
  const names = columns.map(quoteIdent).join(', ');
  const placeholders = (row: number): string =>
    `(${columns.map((_, index) => `$${row * columns.length + index + 1}`).join(', ')})`;
  const assignments = columns
    .slice(1)
    .map((column) => `${quoteIdent(column)} = EXCLUDED.${quoteIdent(column)}`);
  return {
    clear: `DELETE FROM ${table}`,
    createStaged: `${DROP_STAGED_ROWS}
      CREATE TABLE ${STAGED_ROWS_TABLE} AS SELECT ${names} FROM ${table} WITH NO DATA;
      ALTER TABLE ${STAGED_ROWS_TABLE} ADD COLUMN ${STAGED_ORDER} bigserial;`,
    columns,
    idColumn,
    remove: `DELETE FROM ${table} WHERE ${id} = $1`,
    replace: `DELETE FROM ${table};
      INSERT INTO ${table} (${names})
        SELECT DISTINCT ON (${id}) ${names} FROM ${STAGED_ROWS_TABLE} AS staged
        WHERE ${revision} IS NOT NULL AND NOT EXISTS (
          SELECT FROM ${STAGED_ROWS_TABLE} AS deleted
          WHERE deleted.${revision} IS NULL AND deleted.${id} = staged.${id}
            AND deleted.${STAGED_ORDER} > staged.${STAGED_ORDER})
        ORDER BY ${id}, ${revision} DESC, ${STAGED_ORDER} DESC;
      ${DROP_STAGED_ROWS}`,
    revisionColumn,
    stage: (rows) =>
      `INSERT INTO ${STAGED_ROWS_TABLE} (${names}) ` +
      `VALUES ${Array.from({ length: rows }, (_, row) => placeholders(row)).join(', ')}`,
    upsert:
      `INSERT INTO ${table} (${names}) ` +
      `VALUES ${placeholders(0)} ` +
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

/** What the upsert of `row` binds: a column the row does not carry is NULL. */
const upsertValues = ({ columns }: TableStatements, row: Record<string, unknown>): unknown[] =>
  columns.map((column) => row[column] ?? null);

/** A staged change: the row of an upsert. A delete is a key alone, since every upsert has a revision. */
function stagedValues(statements: TableStatements, change: RowChange): unknown[] {
  if (change.op === 'upsert') return upsertValues(statements, change.row);
  const { idColumn } = statements;
  return change.op === 'delete'
    ? upsertValues(statements, { [idColumn]: change.key[idColumn] })
    : [];
}

/** Writes the upserts and deletes `changes` to {@link STAGED_ROWS_TABLE}. */
async function stageChanges(
  tx: PgliteTransaction,
  statements: TableStatements,
  changes: ReadonlyArray<RowChange>,
  maxParameters = MAX_PARAMETERS
): Promise<void> {
  const atOnce = Math.max(1, Math.floor(maxParameters / statements.columns.length));
  for (let from = 0; from < changes.length; from += atOnce) {
    const some = changes.slice(from, from + atOnce);
    await tx.query(
      statements.stage(some.length),
      some.flatMap((change) => stagedValues(statements, change))
    );
  }
}

async function applyChange(
  tx: PgliteTransaction,
  statements: TableStatements,
  change: RowChange
): Promise<void> {
  switch (change.op) {
    case 'upsert':
      await tx.query(statements.upsert, upsertValues(statements, change.row));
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
  {
    chunkRows = SYNC_CHUNK_ROWS,
    dialect,
  }: { readonly chunkRows?: number; readonly dialect?: SinkDialect } = {}
): ChunkedSyncSink {
  const byTable = new Map(
    entries.map((entry) => [entry.table, (dialect?.statements ?? tableStatements)(entry)])
  );
  /** `changes` with each value as its column stores it. */
  const encoded = (
    table: string,
    changes: ReadonlyArray<RowChange>
  ): ReadonlyArray<RowChange> => {
    if (dialect === undefined) return changes;
    const own = statementsOf(table);
    const pick = (row: Record<string, unknown>, columns: ReadonlyArray<string>) =>
      Object.fromEntries(
        columns.map((column) => [column, dialect.encode(table, column, row[column] ?? null)])
      );
    return changes.map((change): RowChange => {
      if (change.op === 'upsert') return { op: 'upsert', row: pick(change.row, own.columns) };
      return change.op === 'delete'
        ? { key: pick(change.key, [own.idColumn]), op: 'delete' }
        : change;
    });
  };
  function statementsOf(table: string) {
    const statements = byTable.get(table);
    if (statements === undefined) {
      throw new Error(`[base-table-sink] no entry for table "${table}"`);
    }
    return statements;
  }

  async function write(
    table: string,
    statements: TableStatements,
    changes: ReadonlyArray<RowChange>,
    also?: (tx: PgliteTransaction) => Promise<void>
  ): Promise<void> {
    if (changes.length === 0 && also === undefined) return;
    await engine.transaction(async (tx) => {
      for (const change of encoded(table, changes)) await applyChange(tx, statements, change);
      await also?.(tx);
    });
  }

  /** The chunks of a batch, each made once the one before it is stored. */
  function* split(table: string, changes: ReadonlyArray<RowChange>): Generator<SyncChunk> {
    const own = statementsOf(table);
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
                await stageChanges(tx, own, encoded(table, rows), dialect?.maxParameters);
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
      yield { adopts, store: (also) => write(table, own, adopts, also) };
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
      const own = statementsOf(table);
      checkRevisions(table, own, changes);
      await write(table, own, changes, also);
    },
    applyInChunks,
  };
}
