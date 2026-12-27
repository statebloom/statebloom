// The registry of the origin's stores: one IndexedDB database outside every store, so it can be read
// before a store is opened and outlives the store's removal. It answers two questions a store cannot
// answer about itself: whether the store a tab booted is still the one in the directory, and whose
// store a directory holds when the engine cannot open it. It also names the data directory of a
// store whose application gave none.
//
// An entry is made by the first boot and removed by a wipe, as its last step. `storeId` is random: a
// store made later in the same directory has another one, so a tab that slept through a wipe notices
// without a clock and without anything left behind. A wipe sets `state` to `'wiping'` before it
// deletes anything, so a boot that finds the mark finishes the removal first (`multitab/runtime.ts`).
// `wipeUser` marks the stores of its user without their election locks, so a tab may be booting or
// using one. A mark is therefore never taken back: `write` refuses to. Everything else an entry goes
// through is done by the holder of the store's election lock.
//
// No user id is stored: `ownerKey` is a SHA-256 of the user id and a random salt of this origin. The
// salt lies beside it, so whoever can read the registry can check a user id they already know.
//
// A store in memory, or outside browser storage, has no entry. If the browser clears the origin's
// storage, the registry goes with the stores.
import { canonicalDataDir } from './data-dir.js';
import { idKey } from './id-key.js';
import { StoreRegistryError } from './store-registry-error.js';

const DATABASE = 'statebloom-registry';
const STORES = 'stores';
const SALT = 'salt';

/** How the data directories this registry named begin; one the application named never does. */
const NAMED = 'idb://statebloom-';

/** What the registry knows of one store. */
export interface StoreEntry {
  /** The canonical spelling of the store's data directory; the entry's key. */
  readonly dataDir: string;
  /**
   * The salted hash of the user the store belongs to. Empty in a directory the application named
   * until a boot has gone through: it may hold the store of another user.
   */
  readonly ownerKey: string;
  /** `'wiping'` from before a wipe deletes anything until nothing is left. */
  readonly state: 'open' | 'wiping';
  /** Random: tells this store from an earlier or later one in the same directory. */
  readonly storeId: string; // parse-once-exempt: random token compared for equality only
  readonly workspaceId: string; // parse-once-exempt: stored as the boot request gave it
}

/** Which store a boot asks for. */
export interface StoreLookup {
  /** Absent: the store of this user and workspace that the registry named. */
  readonly dataDir?: string;
  readonly userId: string; // parse-once-exempt: the application's opaque user id
  readonly workspaceId: string; // parse-once-exempt: compared by its key only
}

/** The registry's operations. Each rejects with `StoreRegistryError` when the browser refuses it. */
export interface StoreRegistry {
  list(): Promise<StoreEntry[]>;
  /** Marks every store of the user as `wiping`, all or none, and returns their entries. */
  markUser(
    userId: string // parse-once-exempt: the application's opaque user id
  ): Promise<StoreEntry[]>;
  /** The entry of the store a boot asks for, made if there is none, and the user's `ownerKey`. */
  open(boot: StoreLookup): Promise<{ entry: StoreEntry; ownerKey: string }>;
  read(dataDir: string): Promise<StoreEntry | undefined>;
  remove(dataDir: string): Promise<void>;
  /**
   * Stores `entry` in place of the one of its `dataDir`. Resolves false, with nothing changed, when that
   * one is of another store or marked as `wiping`, and `entry` does not mark it too.
   */
  write(entry: StoreEntry): Promise<boolean>;
}

/** Whether `entry` may take the place of `stored`; see {@link StoreRegistry.write}. */
export const mayReplace = (stored: StoreEntry | undefined, entry: StoreEntry): boolean =>
  stored?.storeId === entry.storeId && (stored.state === 'open' || entry.state === 'wiping');

/** The entries among `entries` of the user of `ownerKey`, marked as `wiping`. */
export const markedOf = (entries: readonly StoreEntry[], ownerKey: string): StoreEntry[] =>
  entries.flatMap((entry) =>
    entry.ownerKey === ownerKey ? [{ ...entry, state: 'wiping' as const }] : []
  );

/** The entry among `entries` that `boot` asks for, or a new one. */
export function entryFor(
  entries: readonly StoreEntry[],
  boot: StoreLookup,
  ownerKey: string
): StoreEntry {
  const dataDir = boot.dataDir === undefined ? undefined : canonicalDataDir(boot.dataDir);
  const workspace = idKey(boot.workspaceId);
  const found = entries.find((entry) =>
    dataDir === undefined
      ? entry.dataDir.startsWith(NAMED) &&
        entry.ownerKey === ownerKey &&
        idKey(entry.workspaceId) === workspace
      : entry.dataDir === dataDir
  );
  return (
    found ?? {
      dataDir: dataDir ?? `${NAMED}${crypto.randomUUID()}`,
      ownerKey: dataDir === undefined ? ownerKey : '',
      state: 'open',
      storeId: crypto.randomUUID(),
      workspaceId: boot.workspaceId,
    }
  );
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
  const { promise, reject, resolve } = Promise.withResolvers<T>();
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  return promise;
}

/** Runs `work` in one transaction, and resolves once it is committed. */
async function transact<T>(
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => Promise<T>
): Promise<T> {
  try {
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore(STORES, { keyPath: 'dataDir' });
      opening.result.createObjectStore(SALT);
    };
    const db = await settled(opening);
    try {
      const tx = db.transaction([STORES, SALT], mode, { durability: 'strict' });
      const { promise: committed, reject, resolve } = Promise.withResolvers<void>();
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const [result] = await Promise.all([work(tx), committed]);
      return result;
    } finally {
      db.close();
    }
  } catch (cause) {
    throw new StoreRegistryError({ cause });
  }
}

const originSalt = (): Promise<string> =>
  transact('readwrite', async (tx) => {
    const salts = tx.objectStore(SALT);
    const stored = (await settled(salts.get(SALT))) as string | undefined;
    if (stored !== undefined) return stored;
    const salt = crypto.randomUUID();
    await settled(salts.put(salt, SALT));
    return salt;
  });

async function hashOwner(
  salt: string,
  userId: string // parse-once-exempt: the application's opaque user id
): Promise<string> {
  const bytes = new TextEncoder().encode(`${salt}:${userId}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The registry of this origin. It keeps no connection open between two calls. */
export const storeRegistry: StoreRegistry = {
  async open(boot) {
    // Hashed between two transactions: one does not stay open while anything else is awaited.
    const ownerKey = await hashOwner(await originSalt(), boot.userId);
    const entry = await transact('readwrite', async (tx) => {
      const stores = tx.objectStore(STORES);
      const entries = (await settled(stores.getAll())) as StoreEntry[];
      const wanted = entryFor(entries, boot, ownerKey);
      if (!entries.includes(wanted)) await settled(stores.put(wanted));
      return wanted;
    });
    return { entry, ownerKey };
  },
  list: () =>
    transact('readonly', (tx) => settled(tx.objectStore(STORES).getAll()) as Promise<StoreEntry[]>),
  async markUser(userId) {
    const ownerKey = await hashOwner(await originSalt(), userId);
    return transact('readwrite', async (tx) => {
      const stores = tx.objectStore(STORES);
      const marked = markedOf((await settled(stores.getAll())) as StoreEntry[], ownerKey);
      await Promise.all(marked.map((entry) => settled(stores.put(entry))));
      return marked;
    });
  },
  read: (dataDir) =>
    transact(
      'readonly',
      (tx) =>
        settled(tx.objectStore(STORES).get(canonicalDataDir(dataDir))) as Promise<
          StoreEntry | undefined
        >
    ),
  remove: (dataDir) =>
    transact('readwrite', (tx) =>
      settled(tx.objectStore(STORES).delete(canonicalDataDir(dataDir)))
    ),
  write: (entry) =>
    transact('readwrite', async (tx) => {
      const stores = tx.objectStore(STORES);
      const stored = (await settled(stores.get(entry.dataDir))) as StoreEntry | undefined;
      if (!mayReplace(stored, entry)) return false;
      await settled(stores.put(entry));
      return true;
    }),
};
