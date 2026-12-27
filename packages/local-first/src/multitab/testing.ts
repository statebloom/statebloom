// In-process fakes for headless multi-tab tests: a BroadcastChannel bus that delivers to peers
// (never the sender, like the real API) and a serializing exclusive LockManager whose `query`
// reports the locks currently held (the leader's liveness probe reads it).
import { asWorkspaceId } from '@statebloom/core';
import { canonicalDataDir } from '../data-dir.js';
import type { StoreCore, StoreEvent, StoreRequest } from '../protocol.js';
import {
  entryFor,
  markedOf,
  mayReplace,
  type StoreEntry,
  type StoreRegistry,
} from '../store-registry.js';
import type { Leader } from './leader.js';
import type { ChannelLike, ChannelMessage, LockManagerLike } from './protocol.js';

export const flushAsync = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

// Drain async work (the leader's internal request queue is fire-and-forget, so tests cannot await
// it directly) until `predicate` holds or `tries` macrotasks elapse.
export async function waitFor(predicate: () => boolean, tries = 100): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (predicate()) return;
    await flushAsync();
  }
}

/** `createCore` with a core that answers `boot` itself, as an opened store, and passes on the rest. */
export const readyAtBoot =
  (createCore: (emit: (event: StoreEvent) => void) => StoreCore) =>
  (emit: (event: StoreEvent) => void): StoreCore => {
    const core = createCore(emit);
    return {
      dispose: () => core.dispose(),
      async handle(req) {
        if (req.kind === 'boot') {
          emit({ kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false });
        } else await core.handle(req);
      },
    };
  };

/** Boots a leader and then `followers`, all as one user: a leader serves only tabs that booted. */
export async function bootTabs(leader: Leader, followers: readonly string[] = []): Promise<void> {
  const req: StoreRequest = {
    dataDir: 'memory://ws',
    kind: 'boot',
    userId: 'user-a',
    workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
  };
  leader.handleTabRequest(req);
  for (const clientId of followers) leader.onChannelMessage({ clientId, req, type: 'req' });
  for (let i = 0; i < 20; i++) await Promise.resolve(); // no timer, for a test that fakes them
}

export function createChannelBus(): { open(): ChannelLike } {
  const peers = new Set<ChannelLike>();
  return {
    open(): ChannelLike {
      const ch: ChannelLike = {
        onmessage: null,
        postMessage(msg: ChannelMessage) {
          // Deliver on the microtask queue: async like the real API (never synchronous to the
          // sender) but without piling up macrotask timers. A `setTimeout` per message starves the
          // loop once cross-tab traffic and PGlite's own promise chain accumulate.
          for (const peer of peers) {
            if (peer === ch) continue; // BroadcastChannel never echoes to the sender
            queueMicrotask(() => {
              // Like the real API, a channel closed meanwhile receives nothing more.
              if (peers.has(peer)) peer.onmessage?.({ data: msg });
            });
          }
        },
        close() {
          peers.delete(ch);
        },
      };
      peers.add(ch);
      return ch;
    },
  };
}

/** A registry over an array, which a test reads and changes as the origin's database. */
export function makeFakeRegistry(entries: StoreEntry[] = []): StoreRegistry & {
  entries: StoreEntry[];
} {
  const indexOf = (dataDir: string): number =>
    entries.findIndex((entry) => entry.dataDir === canonicalDataDir(dataDir));
  return {
    entries,
    async open(boot) {
      const ownerKey = `key of ${boot.userId}`;
      const entry = entryFor(entries, boot, ownerKey);
      if (!entries.includes(entry)) entries.push(entry);
      return { entry, ownerKey };
    },
    list: async () => [...entries],
    async markUser(userId) {
      const marked = markedOf(entries, `key of ${userId}`);
      for (const entry of marked) entries.splice(indexOf(entry.dataDir), 1, entry);
      return marked;
    },
    read: async (dataDir) => entries[indexOf(dataDir)],
    async remove(dataDir) {
      const at = indexOf(dataDir);
      if (at >= 0) entries.splice(at, 1);
    },
    async write(entry) {
      const at = indexOf(entry.dataDir);
      if (!mayReplace(entries[at], entry)) return false;
      entries.splice(at, 1, entry);
      return true;
    },
  };
}

export function makeFakeLockManager(): LockManagerLike & { granted: string[] } {
  const tail = new Map<string, Promise<unknown>>();
  const granted: string[] = [];
  const held = new Set<string>();
  return {
    granted,
    request(name, _options, callback) {
      const prev = tail.get(name) ?? Promise.resolve();
      const run = prev.then(() => {
        granted.push(name);
        held.add(name);
        return callback();
      });
      const release = (): void => {
        held.delete(name);
      };
      tail.set(name, run.then(release, release));
      return run;
    },
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  };
}
