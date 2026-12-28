// Removes a store's data directory from browser storage, for sign-out. Deleting rows or dropping
// tables leaves their bytes in PGlite's data files and write-ahead log, which script on the origin
// can read; only removing the directory takes them away.
//
// PGlite exports neither a delete nor the names it stores under, so they are repeated here, as
// PGlite 0.5.17 and 0.6.3 have them (`parseDataDir`, `IdbFs`, `OpfsAhpFS` and `Memfs2OpfsFS`):
//   - `idb://<path>`: the IndexedDB database named after the mount point, `/pglite/<path>` with
//     empty, `.` and `..` segments resolved by Emscripten's `FS.lookupPath` (`..` can leave
//     `/pglite`). The OPFS calls refuse a `.` or `..` segment, so nothing is stored under one.
//   - `opfs-ahp://<path>`: the OPFS directory `<path>`, holding `state.txt` and `data/`.
//   - `memfs2opfs://<path>`: the OPFS directory `<path>`, holding the Postgres data directory
//     (`POSTGRES_ENTRIES`).
//   - `memory://`, or any of the above with an empty path: in memory.
// The two OPFS schemes share one tree, and a store's directory may hold other stores and files
// (`opfs-ahp://notes/b` inside `memfs2opfs://notes`), so only the entries named here are removed.
// `data-dir.browser.test.ts` opens each in real browsers and fails when PGlite stores elsewhere.

/** How long a removal waits for the last holder of the directory to let go of it. */
const REMOVE_TIMEOUT_MS = 5000;
const RETRY_MS = 50;

// Fixed texts: a `dataDir` the application named may name a user, so no message quotes it.
const IN_USE =
  '[store] the data directory was not removed in time: another tab or worker may still have it open';
const REFUSED = '[store] the browser failed to remove the data directory';
const NESTED =
  '[store] the data directory was not removed: another store may be stored among its files';
const NOT_BROWSER_STORAGE =
  '[store] the data directory is not in browser storage: the application has to remove it';

/** What an `opfs-ahp://` store keeps in its directory, in the order it is removed. */
const POOL_ENTRIES = ['state.txt', 'data'];

/**
 * What Postgres keeps at the top of a data directory, in the order it is removed. `pg_wal` is first:
 * its files are the ones an open store has locked, so a removal that has to give up has not touched
 * the rest. `PG_VERSION` is last: it marks the directory as a store, so a removal that was cut short
 * can be made again.
 */
const POSTGRES_ENTRIES = [
  'pg_wal',
  'base',
  'global',
  'pg_commit_ts',
  'pg_dynshmem',
  'pg_logical',
  'pg_multixact',
  'pg_notify',
  'pg_replslot',
  'pg_serial',
  'pg_snapshots',
  'pg_stat',
  'pg_stat_tmp',
  'pg_subtrans',
  'pg_tblspc',
  'pg_twophase',
  'pg_xact',
  'pg_hba.conf',
  'pg_hosts.conf',
  'pg_ident.conf',
  'postgresql.auto.conf',
  'postgresql.conf',
  'postmaster.opts',
  'postmaster.pid',
  'PG_VERSION',
];

/**
 * Delete everything PGlite stored for `dataDir` (`idb://`, `opfs-ahp://` or `memfs2opfs://`) in this
 * browser. Resolves without doing anything when nothing is stored or the directory is in memory
 * (`memory://`).
 *
 * Other stores and files in the directory stay, and so does the directory for them. When one of them
 * cannot be told from the store's own files, such as `memfs2opfs://notes/base` inside
 * `memfs2opfs://notes`, it rejects before it deletes anything. Give each store a path that is not
 * inside another's.
 *
 * `StoreHandle.wipe` does this by itself. Call it after `wipeStore` in a host that runs its own
 * engine without `createStore`, or to try again when `wipe()` rejected. Close the engine first, and
 * let no other tab open the directory meanwhile. It waits 5 s for a connection that is still open,
 * then rejects; the browser still deletes an `idb://` directory once its last connection closes, and
 * a boot of that `dataDir` waits until it has. A store the library named is removed by `wipeUser`
 * instead, or by a boot of its user and workspace, which finishes a wipe that failed. It rejects for a
 * directory outside browser storage (a file system path), which it cannot remove.
 */
export async function removeDataDir(dataDir: string): Promise<void> {
  if (dataDir === '' || dataDir.startsWith('memory://')) return;
  const stored = browserPath(dataDir);
  if (stored === undefined) throw new Error(NOT_BROWSER_STORAGE);
  const { path, scheme, segments } = stored;
  if (path === '') return;
  try {
    if (scheme === 'idb') await deleteDatabase(`/${mountPoint(segments).join('/')}`);
    else await removeDirectory(segments, scheme === 'opfs-ahp');
  } catch (error) {
    if (error instanceof Error && [IN_USE, NESTED].includes(error.message)) throw error;
    throw new Error(REFUSED, { cause: error });
  }
}

/**
 * One spelling for every `dataDir` that PGlite opens as the same browser storage, so that tabs
 * which spell it differently agree on its lock and channel. A path without empty, `.` or `..`
 * segments is returned as it is. So is a directory in memory or outside browser storage.
 */
export function canonicalDataDir(dataDir: string): string {
  const stored = browserPath(dataDir);
  if (stored === undefined || stored.path === '') return dataDir;
  const { scheme, segments } = stored;
  // An empty path would mean in memory: the root of an OPFS scheme keeps its slash.
  if (scheme !== 'idb') return `${scheme}://${segments.join('/') || '/'}`;
  const [root, ...rest] = mountPoint(segments);
  if (root === 'pglite') return `idb://${rest.join('/') || '.'}`;
  return `idb://${['..', ...(root === undefined ? [] : [root]), ...rest].join('/')}`;
}

/** Whether PGlite keeps `dataDir` in browser storage, rather than in memory or in a file system. */
export function isBrowserStorage(dataDir: string): boolean {
  return Boolean(browserPath(dataDir)?.path);
}

/** Whether PGlite keeps `dataDir` in memory: `memory://`, or a browser scheme with an empty path. */
export function isInMemory(dataDir: string): boolean {
  return dataDir === '' || dataDir.startsWith('memory://') || browserPath(dataDir)?.path === '';
}

/** The parts of a `dataDir` in browser storage; `undefined` for any other. */
function browserPath(
  dataDir: string
): { path: string; scheme: string; segments: readonly string[] } | undefined {
  const [, scheme, path] = /^(idb|opfs-ahp|memfs2opfs):\/\/(.*)$/s.exec(dataDir) ?? [];
  if (scheme === undefined || path === undefined) return undefined;
  // Both OPFS file systems ignore empty path segments, and so does `FS.lookupPath`.
  return { path, scheme, segments: path.split('/').filter(Boolean) };
}

/** The path where PGlite mounts `idb://<path>`, and so the name of its database. */
function mountPoint(segments: readonly string[]): readonly string[] {
  const resolved = ['pglite'];
  for (const segment of segments) {
    if (segment === '..') resolved.pop();
    else if (segment !== '.') resolved.push(segment);
  }
  return resolved;
}

/** The browser runs the deletion once every connection to the database has closed. */
async function deleteDatabase(name: string): Promise<void> {
  const { promise, reject, resolve } = Promise.withResolvers<void>();
  const request = indexedDB.deleteDatabase(name);
  request.onsuccess = () => resolve();
  request.onerror = () => reject(request.error);
  const timer = setTimeout(() => reject(new Error(IN_USE)), REMOVE_TIMEOUT_MS);
  try {
    await promise;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Removes the store's own entries from its directory, then the directory if that empties it. The
 * check for stores among those entries runs first, so a refusal leaves everything as it was.
 */
async function removeDirectory(segments: readonly string[], accessHandlePool: boolean) {
  const name = segments.at(-1);
  if (name === undefined) throw new Error('the OPFS root is not removed');
  const deadline = performance.now() + REMOVE_TIMEOUT_MS;
  let parent = await navigator.storage.getDirectory();
  let directory;
  try {
    for (const segment of segments.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
    directory = await parent.getDirectoryHandle(name);
  } catch (error) {
    if (isDomError(error, 'NotFoundError')) return; // nothing is stored
    throw error;
  }
  const stored = new Map<string, FileSystemHandle>();
  for await (const handle of directory.values()) stored.set(handle.name, handle);
  const own = (accessHandlePool ? POOL_ENTRIES : POSTGRES_ENTRIES).filter((it) => stored.has(it));
  // Without `PG_VERSION` the directory is no Postgres store: entries named like one's are not its.
  if (!accessHandlePool && own.length > 0 && !stored.has('PG_VERSION')) throw new Error(NESTED);
  for (const entry of own) {
    const handle = stored.get(entry);
    if (handle !== undefined && isDirectory(handle) && (await holdsStore(handle))) {
      throw new Error(NESTED);
    }
  }
  // `state.txt` goes first: a store without it boots empty, one without its files fails to boot.
  for (const entry of own) await removeEntry(directory, entry, deadline, { recursive: true });
  try {
    await removeEntry(parent, name, deadline);
  } catch (error) {
    // Something else is stored in the directory, which stays for it.
    if (!isDomError(error, 'InvalidModificationError')) throw error;
  }
}

/**
 * Whether `directory` is a store's, or has one anywhere below it. A database's directory in `base`
 * has a `PG_VERSION` too, so a Postgres store is known by that and `global` together.
 */
async function holdsStore(directory: FileSystemDirectoryHandle): Promise<boolean> {
  const names = new Set<string>();
  const directories: FileSystemDirectoryHandle[] = [];
  for await (const handle of directory.values()) {
    names.add(handle.name);
    if (isDirectory(handle)) directories.push(handle);
  }
  if (names.has('state.txt') || (names.has('PG_VERSION') && names.has('global'))) return true;
  for (const child of directories) if (await holdsStore(child)) return true;
  return false;
}

const isDirectory = (handle: FileSystemHandle): handle is FileSystemDirectoryHandle =>
  handle.kind === 'directory';

/** Removes an entry if it exists, retrying while an access handle to a file of it is still open. */
async function removeEntry(
  directory: FileSystemDirectoryHandle,
  name: string,
  deadline: number,
  options?: FileSystemRemoveOptions
): Promise<void> {
  for (;;) {
    try {
      await directory.removeEntry(name, options);
      return;
    } catch (error) {
      if (isDomError(error, 'NotFoundError')) return;
      if (!isDomError(error, 'NoModificationAllowedError')) throw error;
      if (performance.now() > deadline) throw new Error(IN_USE, { cause: error });
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, RETRY_MS);
    await promise;
  }
}

const isDomError = (error: unknown, name: string): boolean =>
  error instanceof DOMException && error.name === name;
