// The names of the locks and the channel of one data directory. Apart from `protocol.ts`, which builds
// its Zod schemas when it loads: the page needs these names too (`user-stores.ts`), and ships no Zod.
import { canonicalDataDir, isInMemory } from '../data-dir.js';
import { idKey } from '../id-key.js';

/**
 * What the locks and the channel of a tab are named after: its `dataDir`, except for a store in memory. A
 * directory in memory is no storage that two stores could meet in, and every application passes the same
 * `memory://`, so there each workspace has a name of its own.
 */
export function lockScope(
  dataDir: string,
  workspaceId: string // parse-once-exempt: compared by its key only
): string {
  return isInMemory(dataDir) ? `${idKey(workspaceId)}:${dataDir}` : dataDir;
}

// Both name the storage rather than its spelling: tabs that open one data directory as `idb://notes`
// and `idb://./notes` must share a leader.
export const channelName = (dataDir: string): string => `statebloom:${canonicalDataDir(dataDir)}`;
export const lockName = (dataDir: string): string => `statebloom:${canonicalDataDir(dataDir)}`;
/** The lock a follower holds for its lifetime so the leader can tell it is alive. */
export function clientLockName(
  dataDir: string,
  clientId: string // parse-once-exempt: transport id
): string {
  return `${lockName(dataDir)}:client:${clientId}`;
}
