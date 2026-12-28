// The stores of the origin, across workspaces, from the page: which there are, and the removal of all
// of one user's at sign-out. Both read the registry (`store-registry.ts`), so neither knows a store that
// has no entry there: one in memory, or one of a worker without `createMultiTabRuntime`.
//
// The removal runs in the page. It takes a data directory away, which needs no engine and so no worker,
// and it works for a store that no engine can open. An open store is closed and removed by the tab that
// leads it (`multitab/marked-store.ts`).
import { claimMarkedStore, type MarkedStoreDeps } from './multitab/marked-store.js';
import { storeRegistry } from './store-registry.js';

/**
 * How long one `wipeUser` waits for stores that are open. A leader may take 5 s to remove the directory
 * and 5 s for its other tabs to close, after the requests it had.
 */
export const WIPE_USER_TIMEOUT_MS = 30_000;

/** A store in this browser's storage, as {@link listStores} returns it. */
export interface ListedStore {
  /** Where the store is kept. A directory the application named has the name it gave. */
  readonly dataDir: string;
  /**
   * False in a directory the application named, until a boot of it has gone through. The library does not
   * know whose store it is then, and {@link wipeUser} leaves it alone.
   */
  readonly hasOwner: boolean;
  /** `'wiping'`: a removal has begun. The next boot of the store, or `wipeUser`, finishes it. */
  readonly state: 'open' | 'wiping';
  readonly workspaceId: string; // parse-once-exempt: as the boot gave it
}

/** {@link wipeUser} could not remove every store. The message is fixed and names no user. */
export class WipeUserError extends Error {
  readonly failure = 'stores-left';
  /** How many stores of the user are left. */
  readonly left: number;

  constructor(left: number, options?: ErrorOptions) {
    super(`[store] stores of the user left in this browser: ${left}`, options);
    this.name = 'WipeUserError';
    this.left = left;
  }
}

/**
 * The stores in this origin's browser storage, of every user, without a user id. Stores in memory are not
 * listed, nor those of a worker that does not use `createMultiTabRuntime`. Rejects with
 * `StoreRegistryError` when the browser refuses the registry.
 */
export async function listStores(): Promise<ListedStore[]> {
  const entries = await storeRegistry.list();
  return entries.map(({ dataDir, ownerKey, state, workspaceId }) => ({
    dataDir,
    hasOwner: ownerKey !== '',
    state,
    workspaceId,
  }));
}

/**
 * Sign-out: removes every store of `userId` from this browser's storage, of all workspaces, unsent writes
 * included. Call it in the page, with or without an open store. Every open tab of the user receives an
 * `onWorkerError` with `context.failure` `'store-wiped'` and its store closes, this page's own too: destroy
 * the handle afterwards. Tabs and stores of other users stay as they are.
 *
 * It covers the stores {@link listStores} lists with an owner, also one whose every boot fails. It resolves
 * once none of the user's is left. Otherwise it rejects with {@link WipeUserError}, whose `left` says how
 * many: a tab that hangs may hold one for longer than 30 s. Each of those stays marked, so no boot opens it:
 * the next call, or the next boot of that store, finishes the removal. When the registry could not be
 * written, it rejects with `StoreRegistryError` and has deleted nothing.
 *
 * Do not boot a store for the user while it runs. A new sign-in may follow at once.
 */
export function wipeUser(
  userId: string // parse-once-exempt: the application's opaque user id
): Promise<void> {
  return wipeStoresOf(userId, {
    locks: navigator.locks,
    openChannel: (name) => new BroadcastChannel(name),
    registry: storeRegistry,
  });
}

/** {@link wipeUser} with the browser's parts given, for tests. */
export async function wipeStoresOf(
  userId: string, // parse-once-exempt: the application's opaque user id
  deps: MarkedStoreDeps
): Promise<void> {
  const depth = (dataDir: string): number => dataDir.split('/').length;
  // A store inside the directory of another goes first: it can keep the outer one from being removed.
  const entries = (await deps.registry.markUser(userId)).toSorted(
    (a, b) => depth(b.dataDir) - depth(a.dataDir) || (a.dataDir < b.dataDir ? -1 : 1)
  );
  const { promise: expired, reject } = Promise.withResolvers<never>();
  expired.catch(() => {}); // nothing may be waiting for it
  const timer = setTimeout(
    () => reject(new Error('[store] an open tab did not give up the store in time')),
    WIPE_USER_TIMEOUT_MS
  );
  const errors: unknown[] = [];
  try {
    // Every leader is asked at once, so that one that hangs does not use up the time of the others.
    const claims = entries.map((entry) => claimMarkedStore(entry, deps));
    for (const claim of claims) {
      try {
        await claim.finish(expired);
      } catch (error) {
        errors.push(error);
      }
    }
  } finally {
    clearTimeout(timer);
  }
  if (errors.length > 0) {
    throw new WipeUserError(errors.length, { cause: new AggregateError(errors) });
  }
}
