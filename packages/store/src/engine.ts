// The only module that imports PGlite. Everything else depends on this narrow interface, so the
// engine stays swappable and no SQL-engine types leak upward.
import { PGlite } from '@electric-sql/pglite';
import type { Filesystem } from '@electric-sql/pglite/basefs';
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

/** An open database, in memory. Calls run one at a time, in call order. */
export interface PgliteEngine {
  /** Waits for the calls made before it. */
  close(): Promise<void>;
  exec(sql: string): Promise<void>;
  query<Row>(sql: string, params?: ReadonlyArray<unknown>): Promise<QueryResult<Row>>;
  /**
   * Run `fn` inside a single PGlite transaction: every `tx.exec`, `tx.query` and `tx.copyFrom`
   * commits together on return, or rolls back together if `fn` throws. DDL is transactional too. A
   * sync apply uses this to commit a batch once instead of once per row. Inside `fn` use only `tx`: the
   * engine's own methods wait for the transaction to end, so calling one from `fn` never completes.
   */
  transaction<T>(fn: (tx: PgliteTransaction) => Promise<T>): Promise<T>;
}

export interface OpenEngineOptions {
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

/** PGlite's WebAssembly files; none where it reads them without `fetch`, as in Node. */
interface WasmModules {
  /** Creates a new database; not needed for a dump. */
  readonly initdb?: Promise<WebAssembly.Module>;
  readonly pglite?: Promise<WebAssembly.Module>;
}

async function compiled(file: string, request: Promise<Response>): Promise<WebAssembly.Module> {
  try {
    return await WebAssembly.compileStreaming((await request).clone());
  } catch (cause) {
    throw new WasmDownloadError(file, { cause });
  }
}

/**
 * Downloads and compiles PGlite's `pglite.wasm` and `initdb.wasm`. PGlite drops the rejection when it does
 * so itself, and then never settles (its open pull request 1304 would repair that, and this can go once the
 * supported versions reject). Only PGlite knows the addresses, which a bundler rewrites in PGlite's own code, so
 * this starts a PGlite that opens nothing and takes over its requests. Given an `fs`, PGlite asks for its
 * files before the constructor returns, these two first, and stops at `init`. It keeps the responses,
 * so none is asked for twice.
 */
function loadWasm(): WasmModules {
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
  const [pglite, initdb] = requests;
  if (pglite === undefined || initdb === undefined) return {};
  const modules = {
    initdb: compiled('initdb.wasm', initdb),
    pglite: compiled('pglite.wasm', pglite),
  };
  // Each is awaited by the opens that need it, which may be none.
  for (const module of Object.values(modules)) module.catch(() => {});
  return modules;
}

/** The one {@link loadWasm} of this worker: PGlite would not ask for a file that failed again. */
let wasm: WasmModules | undefined;

/**
 * Opens a PGlite engine in memory. Rejects with {@link WasmBlockedError} where the
 * Content-Security-Policy blocks WebAssembly, and with {@link WasmDownloadError} when `pglite.wasm` or, for a
 * new database, `initdb.wasm` cannot be loaded.
 */
export async function openEngine(options: OpenEngineOptions = {}): Promise<PgliteEngine> {
  assertWasmAllowed(); // PGlite would never settle: it drops the browser's refusal to compile
  wasm ??= loadWasm();
  const [pgliteWasmModule, initdbWasmModule] = await Promise.all([
    wasm.pglite,
    options.loadDataDir === undefined ? wasm.initdb : undefined,
  ]);
  const db = await PGlite.create({
    ...options,
    dataDir: 'memory://',
    ...(pgliteWasmModule && { pgliteWasmModule }),
    ...(initdbWasmModule && { initdbWasmModule }),
  });
  return {
    close: () => db.close(),
    async exec(sql) {
      await db.exec(sql);
    },
    async query<Row>(sql: string, params: ReadonlyArray<unknown> = []) {
      const { rows } = await db.query<Row>(sql, params as unknown[]);
      return { rows };
    },
    transaction: (fn) =>
      db.transaction((tx) =>
        fn({
          async copyFrom(target, data) {
            // PGlite serves a query's `blob` option as the file `/dev/blob`.
            await tx.query(`COPY ${target} FROM '/dev/blob'`, [], { blob: new Blob([data]) });
          },
          async exec(sql) {
            await tx.exec(sql);
          },
          async query<Row>(sql: string, params: ReadonlyArray<unknown> = []) {
            const { rows } = await tx.query<Row>(sql, params as unknown[]);
            return { rows };
          },
        })
      ),
  };
}
