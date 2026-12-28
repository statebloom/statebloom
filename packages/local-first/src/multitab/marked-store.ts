// Removes a store that the registry marks as `wiping`: what a boot does that finds the mark, and what
// `wipeUser` does for each store of its user (`user-stores.ts`). It needs no engine, and no Zod, so it
// runs in the page as well as in a worker.
//
// A tab may still have the store open, when `wipeUser` made the mark or was stopped after it. So the
// leader is told (`wiping`), and removes the store with every tab closed. The election lock is asked for
// at the same time. Whoever gets it with the mark still there removes the store: no tab was open, the
// leader died, or its removal failed. A tab that hangs may get the lock from the leader first, so the
// leader's `wiped` counts too. What counts in the end is the registry, which is read again each time.
import { removeDataDir } from '../data-dir.js';
import type { StoreEntry, StoreRegistry } from '../store-registry.js';
import { electLeader } from './election.js';
import { channelName } from './names.js';
import type { ChannelLike, LockManagerLike } from './protocol.js';

/** What {@link claimMarkedStore} uses of the browser. */
export interface MarkedStoreDeps {
  readonly locks: LockManagerLike | undefined;
  readonly openChannel: ((name: string) => ChannelLike) | undefined;
  readonly registry: StoreRegistry;
}

/** Removes the store of `entry`. The caller holds its election lock. */
export async function removeMarkedStore(entry: StoreEntry, registry: StoreRegistry): Promise<void> {
  await removeDataDir(entry.dataDir);
  await registry.remove(entry.dataDir);
}

/**
 * Asks for the lock of the marked store of `entry`, and its leader to remove it. `finish` resolves once
 * the store is gone and gives the lock back. It rejects when the store could not be removed, or with
 * `expired` when neither the lock nor an answer came before.
 */
export function claimMarkedStore(
  entry: StoreEntry,
  { locks, openChannel, registry }: MarkedStoreDeps
): { finish(expired?: Promise<never>): Promise<void> } {
  let isHeld = false;
  let told = Promise.withResolvers<void>();
  const { promise: granted, resolve } = Promise.withResolvers<void>();
  const lock = electLeader(entry.dataDir, locks, () => {
    isHeld = true;
    resolve();
  });
  const channel = openChannel?.(channelName(entry.dataDir));
  if (channel) {
    channel.onmessage = ({ data }) => {
      const isWiped = typeof data === 'object' && data !== null && 'type' in data;
      if (isWiped && data.type === 'wiped') told.resolve();
    };
    channel.postMessage({ type: 'wiping', storeId: entry.storeId });
  }
  const isMarked = async (): Promise<boolean> => {
    const now = await registry.read(entry.dataDir);
    return now?.storeId === entry.storeId && now.state === 'wiping';
  };
  return {
    async finish(expired) {
      try {
        for (;;) {
          // Both before the read. The holder before this one may have removed the store while it ran, and
          // the entry in its place may be of a store booted since.
          const wasHeld = isHeld;
          told = Promise.withResolvers();
          if (!(await isMarked())) return;
          if (wasHeld) {
            await removeMarkedStore(entry, registry);
            return;
          }
          await Promise.race([granted, told.promise, ...(expired ? [expired] : [])]);
        }
      } finally {
        lock.release();
        channel?.close();
      }
    },
  };
}
