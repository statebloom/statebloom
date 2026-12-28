// The page of `data-dir.browser.test.ts` and `csp.browser.test.ts`: one tab's store handle, and a
// scan of what the browser stores for the origin.
import { asWorkspaceId } from '@statebloom/core';
import { createStore, listStores, removeDataDir, wipeUser, type StoreHandle } from '../../index.js';
import type { StoreEntry } from '../../store-registry.js';
import type { CommitReply, CommitRequest } from './commits.js';
import workerUrl from './store.worker.ts?worker&url';

/** The text the tests write to the store and look for in browser storage. */
export const MARKER = 'marker-7f3a9c51-private-note';

export interface Stored {
  /** The names of the origin's IndexedDB databases, without the registry of stores. */
  databases: string[];
  /** The paths of the directories at the top of the origin's private file system. */
  directories: string[];
  /** Whether any stored value or file contains {@link MARKER}. */
  hasMarker: boolean;
  /** The data directories the registry of stores lists. */
  registered: string[];
}

export interface OpenOptions {
  /** `createStore`'s limit for this boot; its default when absent. */
  bootTimeoutMs?: number;
  /** Absent: the library names the directory. */
  dataDir?: string;
  /** The store has an offline limit of an hour. */
  limited?: true;
  /** The server answers each write, and {@link harness.sent} records it. */
  online?: true;
  /** Drive the store core directly, without `createMultiTabRuntime`. */
  single?: true;
  takeOver?: true;
  userId?: string; // parse-once-exempt: the application's opaque user id, sent by the test
  workspaceId?: string; // parse-once-exempt: plain string from the test, branded with asWorkspaceId where it is used
}

// As the README's "Several tabs on one data directory" shows it: the page enforces Trusted Types.
type ScriptUrls = { createScriptURL: (url: string) => string };
const { trustedTypes } = globalThis as {
  trustedTypes?: { createPolicy: (name: string, rules: ScriptUrls) => ScriptUrls };
};
const policy = trustedTypes?.createPolicy('store-worker', {
  createScriptURL(url) {
    if (url !== workerUrl) throw new TypeError(`${url} is not the store worker`);
    return url;
  },
});
// What this page's workers do, for its console, which `browserSuite` prints when a test fails.
const TRACE = `trace:${crypto.randomUUID()}`;
new BroadcastChannel(TRACE).onmessage = ({ data }: MessageEvent<string>) => console.debug(data);
const startWorker = (options: string): Worker =>
  new Worker(policy?.createScriptURL(workerUrl) ?? workerUrl, {
    name: `${options} ${TRACE}`,
    type: 'module',
  });

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const latin1 = new TextDecoder('latin1');
const contains = (bytes: BufferSource, text: string): boolean =>
  latin1.decode(bytes).includes(text);

const REGISTRY = 'statebloom-registry';

let store: StoreHandle<'notes'> | undefined;
let storeWorker: Worker | undefined;
const sent: string[] = [];
new BroadcastChannel('sent').onmessage = (e: MessageEvent<string>) => sent.push(e.data);
let heldDatabase: IDBDatabase | undefined;
let heldFile: FileSystemWritableFileStream | undefined;
const failures: unknown[] = [];
let titles: string[] = [];

function opened(): StoreHandle<'notes'> {
  if (store === undefined) throw new Error('the page has no open store');
  return store;
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  const { promise, reject, resolve } = Promise.withResolvers<T>();
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  return promise;
}

async function databaseHas(name: string, text: string): Promise<boolean> {
  const db = await done(indexedDB.open(name));
  try {
    for (const table of db.objectStoreNames) {
      const rows = db.transaction(table).objectStore(table);
      for (const row of (await done(rows.getAll())) as { contents?: Uint8Array<ArrayBuffer> }[]) {
        if (row.contents !== undefined && contains(row.contents, text)) return true;
      }
    }
    return false;
  } finally {
    db.close();
  }
}

/** The registry's entries; not opened when it does not exist, since that would create it empty. */
async function registryEntries(): Promise<StoreEntry[]> {
  if (!(await indexedDB.databases()).some(({ name }) => name === REGISTRY)) return [];
  const db = await done(indexedDB.open(REGISTRY));
  try {
    return (await done(db.transaction('stores').objectStore('stores').getAll())) as StoreEntry[];
  } finally {
    db.close();
  }
}

async function directoryHas(directory: FileSystemDirectoryHandle, text: string): Promise<boolean> {
  for await (const { kind, name } of directory.values()) {
    if (kind === 'directory') {
      if (await directoryHas(await directory.getDirectoryHandle(name), text)) return true;
    } else {
      const file = await (await directory.getFileHandle(name)).getFile();
      if (contains(await file.arrayBuffer(), text)) return true;
    }
  }
  return false;
}

async function directoryAt(path: string): Promise<FileSystemDirectoryHandle> {
  let directory = await navigator.storage.getDirectory();
  for (const name of path.split('/')) directory = await directory.getDirectoryHandle(name);
  return directory;
}

/** Every name script on the origin can list: databases, private files and held locks. */
async function names(): Promise<string[]> {
  const found = (await indexedDB.databases()).flatMap(({ name }) => name ?? []);
  const { held = [], pending = [] } = await navigator.locks.query();
  found.push(...[...held, ...pending].flatMap(({ name }) => name ?? []));
  const root = await navigator.storage.getDirectory().catch(() => undefined);
  if (root !== undefined) for await (const name of root.keys()) found.push(name);
  return found;
}

const harness = {
  removeDataDir,
  listStores,
  wipeUser,
  /** Whether any name, value or file of the origin's storage contains `text`, the registry included. */
  async holds(text: string): Promise<boolean> {
    if (JSON.stringify([await names(), await registryEntries()]).includes(text)) return true;
    for (const { name } of await indexedDB.databases()) {
      if (name !== undefined && name !== REGISTRY && (await databaseHas(name, text))) return true;
    }
    const root = await navigator.storage.getDirectory().catch(() => undefined);
    return root !== undefined && directoryHas(root, text);
  },
  /** Makes the closed store in `database` one that an earlier Postgres wrote, which cannot be opened. */
  async age(database: string): Promise<void> {
    const db = await done(indexedDB.open(database));
    const files = db.transaction('FILE_DATA', 'readwrite').objectStore('FILE_DATA');
    const path = `${database}/PG_VERSION`;
    const file = (await done(files.get(path))) as object;
    await done(files.put({ ...file, contents: new TextEncoder().encode('18\n') }, path));
    db.close();
  },
  /**
   * Sends `request` to a new worker that serves `commits.ts`, and terminates it as soon as it
   * answers. Returns what a read found.
   */
  async commitAndKill(request: CommitRequest): Promise<CommitReply['found']> {
    const worker = startWorker('commit');
    const { promise, resolve, reject } = Promise.withResolvers<CommitReply['found']>();
    worker.onmessage = ({ data }: MessageEvent<CommitReply>) => {
      worker.terminate();
      if (data.error === undefined) resolve(data.found);
      else reject(new Error(data.error));
    };
    worker.postMessage(request);
    return promise;
  },
  /** The `context.failure` of every `onWorkerError` this page's store reported. */
  failures: () => failures,
  async open(options: OpenOptions): Promise<void> {
    const name = (['single', 'online', 'limited'] as const).filter((it) => options[it]).join(' ');
    const worker = startWorker(name);
    storeWorker = worker;
    store = await createStore<'notes'>({
      ...(options.dataDir === undefined ? {} : { dataDir: options.dataDir }),
      userId: options.userId ?? 'user-a',
      worker,
      workspaceId: options.workspaceId === undefined ? WS : asWorkspaceId(options.workspaceId),
      ...(options.bootTimeoutMs === undefined ? {} : { bootTimeoutMs: options.bootTimeoutMs }),
      ...(options.takeOver === undefined ? {} : { takeOver: options.takeOver }),
    });
    store.onWorkerError((_, context) => failures.push(context?.['failure']));
  },
  confirmAccess: () => opened().confirmAccess(),
  created: () => opened().created,
  durability: () => opened().durability(),
  /**
   * Asks for persistent storage and emits a write while the browser has not answered. Gives what the
   * handle said before and after; `answer` is absent when the browser gave none within `ms`.
   */
  async askDurability(ms: number): Promise<{ after: string; answer?: string; before: string }> {
    const before = await opened().durability();
    const request = opened().requestDurability();
    await opened().emit({
      id: crypto.randomUUID(),
      entityTable: 'notes',
      entityId: crypto.randomUUID(),
      change: { title: 'written while the browser decides' },
      expectedRevision: 0,
      auditLabel: 'note.create',
      ts: 1,
    });
    const { promise: gaveUp, resolve } = Promise.withResolvers<undefined>();
    setTimeout(resolve, ms);
    const answer = await Promise.race([request, gaveUp]);
    const after = await opened().durability();
    return answer === undefined ? { after, before } : { after, answer, before };
  },
  /** Makes the browser answer as one that grants persistent storage. */
  grantPersistence(): void {
    let isPersisted = false;
    // On the prototype: WebKit may collect `navigator.storage` and make a new one, without what was
    // defined on the old one.
    const storage = StorageManager.prototype;
    Object.defineProperty(storage, 'persisted', { value: async () => isPersisted });
    Object.defineProperty(storage, 'persist', {
      value: async () => (isPersisted = true),
    });
  },
  /** Removes all that the origin stored, the registry of stores included. Close every store first. */
  async clearStorage(): Promise<void> {
    for (const { name } of await indexedDB.databases()) {
      if (name !== undefined) await done(indexedDB.deleteDatabase(name));
    }
  },
  /** Follows the titles of the notes, which `titles` gives. */
  watch(): void {
    opened()
      .source<object, { title: string }>('notes')
      .subscribe({}, (delta) => {
        if (delta.type === 'reset') titles = delta.result.rows.map((row) => row.title);
      });
  },
  titles: () => titles,
  /** Stores the marker twice: in a synced row and in an unsent write. */
  async write(): Promise<void> {
    const id = '5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c';
    await opened().applyChanges('notes', [
      { op: 'upsert', row: { id, revision: 1, title: MARKER } },
    ]);
    await opened().emit({
      id: crypto.randomUUID(),
      entityTable: 'notes',
      entityId: id,
      change: { title: `${MARKER} edited` },
      expectedRevision: 1,
      auditLabel: 'note.title.update',
      ts: 1,
    });
  },
  /**
   * Emits `count` writes at once and terminates the store worker as the `after`th resolves, with
   * the rest in flight. Returns the ids of the writes whose `emit` resolved.
   */
  async emitAndKill(count: number, after: number): Promise<string[]> {
    const resolved: string[] = [];
    const killed = Promise.withResolvers<void>();
    for (let i = 0; i < count; i++) {
      const id = crypto.randomUUID();
      void opened()
        .emit({
          id,
          entityTable: 'notes',
          entityId: crypto.randomUUID(),
          change: { title: `note ${i}` },
          expectedRevision: 0,
          auditLabel: 'note.create',
          ts: i + 1,
        })
        .then(() => {
          resolved.push(id);
          if (resolved.length !== after) return;
          storeWorker?.terminate();
          killed.resolve();
        }, killed.reject);
    }
    await killed.promise;
    return resolved;
  },
  /** Emits a write and gives its id, once the worker has stored it. */
  async emit(): Promise<string> {
    const id = crypto.randomUUID();
    await opened().emit({
      id,
      entityTable: 'notes',
      entityId: crypto.randomUUID(),
      change: { title: 'a note' },
      expectedRevision: 0,
      auditLabel: 'note.create',
      ts: 1,
    });
    return id;
  },
  flush: () => opened().flush(),
  /** How many writes have no answer from the server. */
  pending: async (): Promise<number> => (await opened().syncState()).pending,
  /** The ids of the writes an `online` store's server received. */
  sent: () => sent,
  /** The names in the directory `path` of the origin private file system. */
  async entries(path: string): Promise<string[]> {
    const names: string[] = [];
    for await (const name of (await directoryAt(path)).keys()) names.push(name);
    return names.sort();
  },
  /** Writes a file that belongs to no store into the directory `path`. */
  async putFile(path: string, name: string): Promise<void> {
    const file = await (await directoryAt(path)).getFileHandle(name, { create: true });
    const writable = await file.createWritable();
    await writable.write('not a store');
    await writable.close();
  },
  /**
   * Removes `dataDir` with a call of `removeDataDir` that stops for good after it has deleted one
   * entry, as in a killed worker, then with another, until one gets to its end. Gives how many stopped.
   */
  async removeInSteps(dataDir: string): Promise<number> {
    const { prototype } = FileSystemDirectoryHandle;
    const { removeEntry } = prototype;
    try {
      for (let stops = 0; ; stops += 1) {
        const stopped = Promise.withResolvers<boolean>();
        prototype.removeEntry = async function (...args) {
          await removeEntry.apply(this, args);
          stopped.resolve(false);
          await new Promise(() => {});
        };
        const removed = removeDataDir(dataDir).then(() => true);
        if (await Promise.race([removed, stopped.promise])) return stops;
      }
    } finally {
      prototype.removeEntry = removeEntry;
    }
  },
  /** Opens a connection to `database`, outside any store, until {@link release}. */
  async holdDatabase(database: string): Promise<void> {
    heldDatabase = await done(indexedDB.open(database));
  },
  /** Locks a file in the access handle pool of `opfs-ahp://<directory>` until {@link release}. */
  async holdPoolFile(directory: string): Promise<void> {
    const root = await navigator.storage.getDirectory();
    const data = await (await root.getDirectoryHandle(directory)).getDirectoryHandle('data');
    heldFile = await (await data.getFileHandle('held', { create: true })).createWritable();
  },
  async release(): Promise<void> {
    heldDatabase?.close();
    await heldFile?.abort();
  },
  /** Stops the store worker, all of it, for `ms`: it waits for an answer the server delays. */
  block(ms: number): void {
    storeWorker?.postMessage({ block: ms });
  },
  registryEntries,
  /** Marks every store of the registry as a wipe does before it deletes anything. */
  async markWiping(): Promise<void> {
    const entries = await registryEntries();
    const db = await done(indexedDB.open(REGISTRY));
    const stores = db.transaction('stores', 'readwrite').objectStore('stores');
    for (const entry of entries) await done(stores.put({ ...entry, state: 'wiping' }));
    db.close();
  },
  names,
  destroy: () => opened().destroy(),
  revoke: (erase: boolean) => opened().evict(WS, 'revoked', { erase }),
  wipe: () => opened().wipe(),
  /** What the browser stores for the origin. Call it with every store closed. */
  async stored(): Promise<Stored> {
    const databases = (await indexedDB.databases())
      .flatMap(({ name }) => (name === undefined || name === REGISTRY ? [] : [name]))
      .sort();
    let hasMarker = false;
    for (const name of databases) hasMarker ||= await databaseHas(name, MARKER);
    // Playwright's WebKit fails this call in a context without a profile on disk.
    const root = await navigator.storage.getDirectory().catch(() => undefined);
    const directories: string[] = [];
    if (root !== undefined) {
      for await (const name of root.keys()) directories.push(name);
      hasMarker ||= await directoryHas(root, MARKER);
    }
    const registered = (await registryEntries()).map((entry) => entry.dataDir);
    return { databases, directories: directories.sort(), hasMarker, registered };
  },
};

export type Harness = typeof harness;

Object.assign(globalThis, { harness });
