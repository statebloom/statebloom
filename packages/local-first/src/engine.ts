// The only module that imports PGlite. Everything else depends on this narrow interface, so the
// engine stays swappable and no SQL-engine types leak upward.
import { PGlite } from '@electric-sql/pglite';

export interface QueryResult<Row> {
  rows: Row[];
}

/** The narrow query surface available inside `PgliteEngine.transaction()`. */
export interface PgliteTransaction {
  /**
   * Bulk-load rows with one `COPY <target> FROM`: `target` is the quoted table and column
   * list (`"t" ("a", "b")`), `data` the rows in COPY's text format, one per line.
   */
  copyFrom(target: string, data: string): Promise<void>;
  /** Run one or more `;`-separated statements without parameters, e.g. a block of DDL. */
  exec(sql: string): Promise<void>;
  query<Row>(sql: string, params?: ReadonlyArray<unknown>): Promise<QueryResult<Row>>;
}

export interface PgliteEngine {
  close(): Promise<void>;
  exec(sql: string): Promise<void>;
  query<Row>(sql: string, params?: ReadonlyArray<unknown>): Promise<QueryResult<Row>>;
  /**
   * Run `fn` inside a single PGlite transaction: every `tx.exec`, `tx.query` and `tx.copyFrom`
   * commits together on return, or rolls back together if `fn` throws. DDL is transactional too. A
   * sync apply uses this to commit a batch once instead of once per row; a schema-upgrade boot uses
   * it so an interrupted upgrade leaves the previous schema and its intent log in place. Inside `fn`
   * use only `tx`: the engine's own methods wait for the transaction to end, so calling one from
   * `fn` never completes.
   */
  transaction<T>(fn: (tx: PgliteTransaction) => Promise<T>): Promise<T>;
}

export interface OpenEngineOptions {
  /** Data directory URL, typically `memory://` for the in-memory store. */
  dataDir: string;
  /**
   * An initialised cluster to load instead of running initdb (PGlite's `loadDataDir`): a tarball
   * from `dumpDataDir` of an engine opened with the same PGlite version and these same options.
   * Absent: PGlite runs initdb itself.
   */
  loadDataDir?: Blob;
}

export async function openEngine(options: OpenEngineOptions): Promise<PgliteEngine> {
  const db = options.loadDataDir
    ? await PGlite.create({ dataDir: options.dataDir, loadDataDir: options.loadDataDir })
    : await PGlite.create(options.dataDir);
  return {
    async exec(sql) {
      await db.exec(sql);
    },
    async query<Row>(sql: string, params: ReadonlyArray<unknown> = []) {
      const res = await db.query<Row>(sql, params as unknown[]);
      return { rows: res.rows };
    },
    async transaction<T>(fn: (tx: PgliteTransaction) => Promise<T>): Promise<T> {
      return db.transaction(async (tx) => {
        return fn({
          async copyFrom(target, data) {
            // PGlite serves a query's `blob` option as the file `/dev/blob`.
            await tx.query(`COPY ${target} FROM '/dev/blob'`, [], { blob: new Blob([data]) });
          },
          async exec(sql) {
            await tx.exec(sql);
          },
          async query<Row>(sql: string, params: ReadonlyArray<unknown> = []) {
            const res = await tx.query<Row>(sql, params as unknown[]);
            return { rows: res.rows };
          },
        });
      });
    },
    async close() {
      await db.close();
    },
  };
}
