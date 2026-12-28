// The only module that imports PGlite. Everything else depends on this narrow interface, so the
// engine stays swappable and no SQL-engine types leak upward.
import { PGlite, type PGliteOptions } from '@electric-sql/pglite';
import type { Filesystem } from '@electric-sql/pglite/basefs';
import { isBrowserStorage } from './data-dir.js';
import { StorageFlushError } from './storage-flush-error.js';
import { WasmBlockedError, WasmDownloadError } from './wasm-blocked.js';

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

/**
 * An open database. Calls run one at a time, in call order. One that resolved is in the `dataDir`'s
 * storage; one that could not be written there rejects with `StorageFlushError`, and the engine opens
 * the database again from storage before it runs the next.
 */
export interface PgliteEngine {
  close(): Promise<void>;
  exec(sql: string): Promise<void>;
  query<Row>(sql: string, params?: ReadonlyArray<unknown>): Promise<QueryResult<Row>>;
  /**
   * `query` for one statement that only reads. It runs in a read-only transaction and writes nothing to
   * storage, where `query` looks through every file of the `dataDir` after each statement, a `SELECT`
   * included. A statement that would write rejects. What it reads is stored already: a call that writes
   * resolves, and lets the next one run, only once it is.
   */
  read<Row>(sql: string, params?: ReadonlyArray<unknown>): Promise<QueryResult<Row>>;
  /**
   * Run `fn` inside a single PGlite transaction: every `tx.exec`, `tx.query` and `tx.copyFrom`
   * commits together on return, or rolls back together if `fn` throws. DDL is transactional too. A
   * sync apply uses this to commit a batch once instead of once per row; a schema-upgrade boot uses
   * it so an interrupted upgrade leaves the previous schema and its intent log in place. Inside `fn`
   * use only `tx`: the engine's own methods wait for the transaction to end, so calling one from
   * `fn` never completes.
   *
   * It resolves once the commit is in the `dataDir`'s storage, so it outlives the worker.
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

// The smallest valid module, the magic number and version alone: compiling it fails only where the
// Content-Security-Policy blocks WebAssembly.
const EMPTY_MODULE = Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0);

function assertWasmAllowed(): void {
  try {
    new WebAssembly.Module(EMPTY_MODULE);
  } catch (error) {
    if (error instanceof Error && error.name === 'CompileError') throw new WasmBlockedError();
    throw error;
  }
}

/**
 * Downloads and compiles PGlite's `pglite.wasm`. PGlite drops the rejection when it does so itself, and
 * then never settles. Only it knows the file's address, which a bundler rewrites in PGlite's own code, so
 * this starts a PGlite that opens nothing and takes over its request. Given an `fs`, PGlite asks for its
 * files before the constructor returns, `pglite.wasm` first, and stops at `init`. It keeps the responses,
 * so none is asked for twice. Undefined where it reads the file without `fetch`, as in Node.
 */
async function loadWasm(): Promise<WebAssembly.Module | undefined> {
  const { fetch } = globalThis;
  const requests: Promise<Response>[] = [];
  globalThis.fetch = (...args) => {
    const request = fetch(...args);
    requests.push(request);
    return request;
  };
  try {
    const init = () => Promise.reject(new Error('opened for its requests alone'));
    const unopened = new PGlite({ fs: { init } as unknown as Filesystem, initialMemory: 65_536 });
    unopened.waitReady.catch(() => {});
  } finally {
    globalThis.fetch = fetch;
  }
  const [request] = requests;
  if (request === undefined) return undefined;
  try {
    return await WebAssembly.compileStreaming((await request).clone());
  } catch (cause) {
    throw new WasmDownloadError({ cause });
  }
}

/** The one {@link loadWasm} of this worker: PGlite would not ask for a file that failed again. */
let wasm: ReturnType<typeof loadWasm> | undefined;

async function start(options: PGliteOptions): Promise<PGlite> {
  // `create` keeps a PGlite that failed to start to itself, with its directory in browser storage still
  // open. Nothing could then remove the directory for as long as the worker runs.
  if (!isBrowserStorage(options.dataDir ?? '')) return PGlite.create(options);
  const db = new PGlite(options);
  try {
    await db.waitReady;
  } catch (error) {
    await abandon(db);
    throw error;
  }
  return db;
}

/**
 * Opens a PGlite engine on `dataDir`. Rejects with {@link WasmBlockedError} where the
 * Content-Security-Policy blocks WebAssembly, and with {@link WasmDownloadError} when `pglite.wasm` cannot
 * be loaded, before anything is opened. A directory in browser storage
 * that could not be opened is closed again, so it can be removed.
 */
export async function openEngine(options: OpenEngineOptions): Promise<PgliteEngine> {
  if (options.dataDir === undefined) {
    // PGlite would open this in memory and lose every write.
    throw new Error(
      '[store] the boot request names no dataDir: pass one to createStore, or run the store core in createMultiTabRuntime'
    );
  }
  assertWasmAllowed(); // PGlite would never settle: it drops the browser's refusal to compile
  const pgliteWasmModule = await (wasm ??= loadWasm());
  const loaded = pgliteWasmModule && { pgliteWasmModule };
  const { dataDir } = options;
  return createEngine(
    await start({ ...options, ...loaded }),
    () => new PGlite({ dataDir, ...loaded })
  );
}

/**
 * Close a PGlite that is ahead of its storage or did not start, and write nothing more: some of its
 * filesystems flush when they close, which would store what a caller was told is not stored.
 */
async function abandon(db: PGlite): Promise<void> {
  if (db.fs !== undefined) db.fs.syncToFs = async () => {};
  try {
    await db.close();
  } catch {
    try {
      // `close` refuses one that did not start. The OPFS file systems let go of their files in `closeFs`,
      // the IndexedDB one of its connection when the module exits.
      await db.fs?.closeFs();
      db.Module._emscripten_force_exit(0);
    } catch {
      // It is not used again either way, and the open that follows reports a storage that is still held.
    }
  }
}

/**
 * The engine over an open PGlite; `reopen` starts another on the same storage. Kernel-internal, for
 * `openEngine` and for a test that holds the storage itself.
 */
export function createEngine(first: PGlite, reopen: () => PGlite): PgliteEngine {
  let db: PGlite | undefined = first;
  let closed = false;
  // The error of a flush that failed, until its PGlite is abandoned.
  let flushFailure: { readonly cause: unknown } | undefined;
  // Set for the one call that runs, while it is a `read`.
  let isReading = false;
  let tail: Promise<unknown> = Promise.resolve();

  function watchFlushes(opened: PGlite): void {
    // PGlite rejects a call with the bare error of its filesystem, which cannot be told from others.
    opened.syncToFs = async () => {
      if (isReading) return;
      try {
        await PGlite.prototype.syncToFs.call(opened);
      } catch (cause) {
        flushFailure = { cause };
        throw cause;
      }
    };
  }

  async function openAgain(): Promise<PGlite> {
    const opened = reopen();
    try {
      await opened.waitReady;
    } catch (cause) {
      await abandon(opened);
      throw new StorageFlushError(cause);
    }
    watchFlushes(opened);
    db = opened;
    return opened;
  }

  // Behind every earlier call. PGlite runs one at a time as well, but would answer the calls it has
  // queued from memory after a flush failed.
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const result = tail.then(run);
    tail = result.catch(() => {});
    return result;
  }

  function call<T>(run: (db: PGlite) => Promise<T>): Promise<T> {
    return inTurn(async () => {
      if (closed) throw new Error('[store] the engine is closed');
      const opened = db ?? (await openAgain());
      try {
        return await run(opened);
      } catch (error) {
        if (flushFailure === undefined) throw error;
        // PGlite holds a commit that storage does not or, when the flush before BEGIN failed, an open
        // transaction that would swallow the calls after it.
        const { cause } = flushFailure;
        flushFailure = undefined;
        db = undefined;
        await abandon(opened);
        throw new StorageFlushError(cause);
      }
    });
  }

  watchFlushes(first);
  return {
    exec: (sql) =>
      call(async (opened) => {
        await opened.exec(sql);
      }),
    query: <Row>(sql: string, params: ReadonlyArray<unknown> = []) =>
      call(async (opened) => {
        const res = await opened.query<Row>(sql, params as unknown[]);
        return { rows: res.rows };
      }),
    read: <Row>(sql: string, params: ReadonlyArray<unknown> = []) =>
      call(async (opened) => {
        isReading = true;
        try {
          return await opened.transaction(async (tx) => {
            // Postgres then refuses every write of the one statement that follows.
            await tx.exec('SET TRANSACTION READ ONLY');
            const res = await tx.query<Row>(sql, params as unknown[]);
            return { rows: res.rows };
          });
        } finally {
          isReading = false;
        }
      }),
    transaction: <T>(fn: (tx: PgliteTransaction) => Promise<T>) =>
      call(async (opened) => {
        const result = await opened.transaction((tx) =>
          fn({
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
          })
        );
        // PGlite writes to storage before BEGIN and not after COMMIT (PGlite issue 1065), so
        // a worker stopped now would boot without the commit. `query` and `exec` flush by
        // themselves. Remove once every PGlite version of the peer range flushes after COMMIT.
        await opened.syncToFs();
        return result;
      }),
    close: () =>
      inTurn(async () => {
        closed = true;
        await db?.close();
      }),
  };
}
