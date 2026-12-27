// What the registry of stores tells a tab that was not looking: that its store was wiped, that a wipe
// was cut short, and whose store a directory holds that cannot be opened. The election lock is granted
// by hand and one tab's messages can be held back, so a test decides which of the two arrives first.
// The directory is a plain object behind a stubbed `indexedDB`, which is all `removeDataDir` uses.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreCore, StoreEvent, StoreRequest, TabBootRequest } from '../protocol.js';
import { StoreRegistryError } from '../store-registry-error.js';
import { storeRegistry, type StoreEntry, type StoreRegistry } from '../store-registry.js';
import { OWNER_ERROR_EVENT } from '../store-owner.js';
import { lockName, type LockManagerLike } from './protocol.js';
import { createMultiTabRuntime } from './runtime.js';
import { createChannelBus, makeFakeLockManager, makeFakeRegistry, waitFor } from './testing.js';

const DIR = 'idb://notes';
const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false };
const bootAs = (userId: string, more: Partial<TabBootRequest> = {}): TabBootRequest => ({
  kind: 'boot',
  dataDir: DIR,
  userId,
  workspaceId: WS,
  ...more,
});
const write = (id: string): StoreRequest => ({
  kind: 'emit',
  spec: {
    auditLabel: 'a.b',
    change: {},
    entityId: 'e',
    entityTable: 't',
    expectedRevision: 0,
    id,
    ts: 1,
  },
});
const settle = () => waitFor(() => false, 15);

interface Store {
  owner?: string;
  writes: string[];
}

/** The origin's stores by data directory, and what was done to them, in order. */
let stores: Map<string, Store>;
let log: string[];
let removalFails: boolean;

beforeEach(() => {
  stores = new Map();
  log = [];
  removalFails = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('indexedDB', {
    deleteDatabase(name: string) {
      const request = { error: new Error('refused'), onerror() {}, onsuccess() {} };
      queueMicrotask(() => {
        if (removalFails) {
          request.onerror();
          return;
        }
        log.push('remove directory');
        stores.delete(`idb://${name.slice('/pglite/'.length)}`);
        request.onsuccess();
      });
      return request;
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A core over `stores`; one that `cannotOpen` answers its boot with an error of its own. */
const coreOf =
  (name: string, cannotOpen: boolean) =>
  (emit: (event: StoreEvent) => void): StoreCore => {
    let dir = '';
    return {
      async handle(req) {
        log.push(`${name}:${req.kind}`);
        if (req.kind === 'boot') {
          dir = req.dataDir;
          const store = stores.get(dir) ?? { writes: [] };
          if (cannotOpen) emit({ kind: 'error', message: 'disk I/O error' });
          else if (store.owner !== undefined && store.owner !== req.userId && !req.takeOver) {
            emit(OWNER_ERROR_EVENT);
          } else {
            stores.set(dir, store.owner === req.userId ? store : { owner: req.userId, writes: [] });
            emit(READY);
          }
        } else if (req.kind === 'emit') {
          stores.get(dir)?.writes.push(req.spec.id);
          emit({ kind: 'emitted', intentId: req.spec.id });
        } else if (req.kind === 'wipe') {
          stores.set(dir, { writes: [] });
          emit({ kind: 'closed' });
        } else if (req.kind === 'dispose') emit({ kind: 'closed' });
      },
      async dispose() {},
    };
  };

/** Opens tabs of one browser. With `byHand`, `lead` grants the election lock of {@link DIR}. */
function browser(registry: StoreRegistry, byHand = false) {
  const bus = createChannelBus();
  const locks = makeFakeLockManager();
  const candidates = new Map<string, () => Promise<void>>();
  return {
    lead: (name: string): void => void candidates.get(name)?.(),
    locks,
    open(name: string, cannotOpen = false) {
      const events: StoreEvent[] = [];
      const channel = bus.open();
      const held: { data: unknown }[] = [];
      let holding = false;
      const tabLocks: LockManagerLike = {
        query: () => locks.query(),
        request(lock, options, callback) {
          if (!byHand || lock !== lockName(DIR)) return locks.request(lock, options, callback);
          candidates.set(name, callback);
          return new Promise(() => {});
        },
      };
      const runtime = createMultiTabRuntime({
        clientId: name,
        createCore: coreOf(name, cannotOpen),
        emitToTab: (event) => events.push(event),
        locks: tabLocks,
        openChannel: () => ({
          close: () => channel.close(),
          get onmessage() {
            return channel.onmessage;
          },
          set onmessage(handler) {
            channel.onmessage = (e) => {
              if (holding) held.push(e);
              else handler?.(e);
            };
          },
          postMessage: (msg) => channel.postMessage(msg),
        }),
        registry,
      });
      return {
        die: () => channel.close(),
        failures: () =>
          events.flatMap((e) => (e.kind === 'error' ? [e.context?.['failure'] ?? e.message] : [])),
        has: (kind: StoreEvent['kind']) => events.some((e) => e.kind === kind),
        /** Holds back the messages of the other tabs, as in a tab whose worker does not run. */
        hold: () => (holding = true),
        release() {
          holding = false;
          for (const e of held.splice(0)) channel.onmessage?.(e);
        },
        runtime,
        send: (req: StoreRequest | TabBootRequest) => runtime.handleTabRequest(req),
      };
    },
  };
}

describe('a tab that gets the lead after a wipe it has not heard of', () => {
  it.each(['lock first', 'message first'])(
    'opens nothing, sends nothing and reports store-wiped: %s',
    async (order) => {
      const registry = makeFakeRegistry();
      const tabs = browser(registry, true);
      const a = tabs.open('a');
      a.send(bootAs('user-a'));
      await settle();
      tabs.lead('a');
      await settle();
      const late = tabs.open('late');
      late.send(bootAs('user-a'));
      await settle();
      expect(late.has('ready')).toBe(true);
      late.hold();
      late.send(write('held'));
      a.send({ kind: 'wipe' });
      // The late tab's liveness lock stays taken, so the leader gives up waiting for it.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      for (let i = 0; i < 60; i++) await Promise.resolve();
      await vi.advanceTimersByTimeAsync(5000);
      vi.useRealTimers();
      expect(a.has('closed')).toBe(true);
      expect(registry.entries).toEqual([]);

      if (order === 'lock first') {
        tabs.lead('late');
        await settle();
        late.release();
      } else {
        late.release();
        await settle();
        tabs.lead('late');
      }
      await settle();

      expect(late.failures()).toEqual(['store-wiped']);
      expect(late.has('closed')).toBe(true);
      expect(log.filter((line) => line.startsWith('late:'))).toEqual([]);
      expect(stores.size).toBe(0);
      expect(registry.entries).toEqual([]);
    }
  );

  it('does not lead the store another user made in the directory since', async () => {
    const registry = makeFakeRegistry();
    const tabs = browser(registry, true);
    const late = tabs.open('late');
    late.send(bootAs('user-a'));
    late.send(write('held'));
    await settle();
    await registry.remove(DIR);
    const { entry } = await registry.open(bootAs('user-b'));
    stores.set(DIR, { owner: 'user-b', writes: ['b-write'] });
    tabs.lead('late');
    await settle();

    expect(late.failures()).toEqual(['store-wiped']);
    expect(log).toEqual([]);
    expect(registry.entries).toEqual([entry]);
    expect(stores.get(DIR)?.writes).toEqual(['b-write']);
  });
});

describe('signing in after a wipe', () => {
  it.each([
    ['the same user', 'user-a', DIR],
    ['another user', 'user-b', DIR],
    ['the same user, in a directory the library names', 'user-a', undefined],
  ])('boots an empty store at once for %s', async (_name, userId, dataDir) => {
    const registry = makeFakeRegistry();
    const tabs = browser(registry);
    const { dataDir: _dir, ...unnamed } = bootAs('user-a');
    const first = tabs.open('first');
    first.send(dataDir === undefined ? unnamed : bootAs('user-a'));
    first.send(write('old'));
    first.send({ kind: 'wipe' });
    const second = tabs.open('second');
    await waitFor(() => first.has('closed'));
    second.send(dataDir === undefined ? { ...unnamed, userId } : bootAs(userId));
    await waitFor(() => second.has('ready'));

    expect(second.failures()).toEqual([]);
    expect([...stores.values()]).toEqual([{ owner: userId, writes: [] }]);
    expect(registry.entries).toEqual([
      expect.objectContaining({ ownerKey: `key of ${userId}`, state: 'open' }),
    ]);
  });

  it('lets a takeover go on after the wipe it caused', async () => {
    const registry = makeFakeRegistry();
    const tabs = browser(registry);
    const a = tabs.open('a');
    a.send(bootAs('user-a'));
    await waitFor(() => a.has('ready'));
    const b = tabs.open('b');
    b.send(bootAs('user-b', { takeOver: true }));
    await waitFor(() => b.has('ready'));

    expect(a.failures()).toEqual(['store-wiped']);
    expect(b.failures()).toEqual([]);
    expect(stores.get(DIR)).toEqual({ owner: 'user-b', writes: [] });
    expect(registry.entries).toEqual([
      expect.objectContaining({ ownerKey: 'key of user-b', state: 'open' }),
    ]);
  });
});

describe('a wipe that was cut short', () => {
  // The worker stops for good at the step, as a killed one does: that call never settles.
  const never = new Promise<never>(() => {});
  const steps: Record<string, (registry: StoreRegistry) => StoreRegistry> = {
    'after the mark, before anything is deleted': (registry) => ({
      ...registry,
      async write(entry) {
        await registry.write(entry);
        if (entry.state === 'wiping') await never;
      },
    }),
    'after the directory is gone, before its entry is': (registry) => ({
      ...registry,
      remove: () => never,
    }),
  };

  it.each(Object.keys(steps))('%s: the next boot finishes it first', async (step) => {
    const registry = makeFakeRegistry();
    const killed = browser(steps[step]?.(registry) ?? registry).open('killed');
    killed.send(bootAs('user-a'));
    killed.send(write('secret'));
    killed.send({ kind: 'wipe' });
    await settle();
    const [marked] = registry.entries;
    expect(marked?.state).toBe('wiping');
    log = [];

    const next = browser(registry).open('next'); // the killed worker's locks are free
    next.send(bootAs('user-a'));
    await waitFor(() => next.has('ready'));

    expect(log).toEqual(['remove directory', 'next:boot']);
    expect(stores.get(DIR)).toEqual({ owner: 'user-a', writes: [] });
    expect(registry.entries).toHaveLength(1);
    expect(registry.entries[0]?.storeId).not.toBe(marked?.storeId);
  });

  it('is finished by a tab that was waiting for the lead, which then closes', async () => {
    const registry = makeFakeRegistry();
    const tabs = browser(registry, true);
    const waiting = tabs.open('waiting');
    waiting.send(bootAs('user-a'));
    waiting.send({ kind: 'wipe' });
    await settle();
    stores.set(DIR, { owner: 'user-a', writes: ['secret'] });
    registry.entries.splice(0, 1, { ...(registry.entries[0] as StoreEntry), state: 'wiping' });
    tabs.lead('waiting');
    await settle();

    expect(log).toEqual(['remove directory']);
    expect(registry.entries).toEqual([]);
    expect(waiting.failures()).toEqual(['store-wiped']);
    expect(waiting.has('closed')).toBe(true); // resolves its own `wipe()`
  });

  it('keeps its mark while the directory cannot be removed, and no boot opens the store', async () => {
    const registry = makeFakeRegistry();
    removalFails = true;
    const first = browser(registry).open('first');
    first.send(bootAs('user-a'));
    first.send({ kind: 'wipe' });
    await waitFor(() => first.has('closed'));
    expect(first.failures()).toEqual(['wipe']);
    log = [];

    const next = browser(registry).open('next');
    next.send(bootAs('user-a'));
    await waitFor(() => next.failures().length > 0);
    expect(next.failures()).toEqual(['wipe']);
    expect(log).toEqual([]);
    expect(registry.entries.map((entry) => entry.state)).toEqual(['wiping']);
  });
});

describe('the owner the registry names', () => {
  async function signOutOfUnopenable(owner: string) {
    const registry = makeFakeRegistry();
    const { entry } = await registry.open(bootAs(owner));
    await registry.write({ ...entry, ownerKey: `key of ${owner}` });
    stores.set(DIR, { owner, writes: ['stored'] });
    const tab = browser(registry).open('a', true);
    tab.send(bootAs('user-a'));
    tab.send({ kind: 'wipe' });
    await waitFor(() => tab.has('closed'));
    return { registry, tab };
  }

  it('lets a sign-out remove a store that cannot be opened', async () => {
    const { registry, tab } = await signOutOfUnopenable('user-a');
    expect(tab.failures()).toEqual(['disk I/O error']);
    expect(log).toEqual(['a:boot', 'a:dispose', 'remove directory']);
    expect(stores.size).toBe(0);
    expect(registry.entries).toEqual([]);
  });

  it('keeps such a store when it is another user’s', async () => {
    const { registry, tab } = await signOutOfUnopenable('user-b');
    expect(tab.failures()).toEqual(['disk I/O error', 'wipe']);
    expect(stores.get(DIR)?.writes).toEqual(['stored']);
    expect(registry.entries.map((entry) => entry.state)).toEqual(['open']);
  });

  it('is not the user of a boot the store refused', async () => {
    const registry = makeFakeRegistry();
    stores.set(DIR, { owner: 'user-a', writes: ['stored'] });
    const b = browser(registry).open('b');
    b.send(bootAs('user-b'));
    await waitFor(() => b.has('closed'));
    expect(b.failures()).toEqual(['store-owner']);
    expect(registry.entries.map((entry) => entry.ownerKey)).toEqual(['']);
  });
});

describe('a registry the browser refuses', () => {
  const refused = () => Promise.reject(new StoreRegistryError());

  it.each(['open', 'read', 'write'] as const)(
    'opens no store when it cannot %s',
    async (operation) => {
      const registry = makeFakeRegistry();
      const tab = browser({ ...registry, [operation]: refused }).open('a');
      tab.send(bootAs('user-a'));
      await waitFor(() => tab.failures().length > 0);
      expect(tab.failures()).toEqual(['store-registry']);
      expect(tab.has('ready')).toBe(false);
    }
  );

  it('opens no store in a browser without IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const tab = browser(storeRegistry).open('a');
    tab.send(bootAs('user-a'));
    await waitFor(() => tab.failures().length > 0);
    expect(tab.failures()).toEqual(['store-registry']);
    expect(log).toEqual([]);
  });

  it('deletes nothing when a wipe cannot be marked', async () => {
    const registry = makeFakeRegistry();
    let refusing = false;
    const tab = browser({
      ...registry,
      write: (entry) => (refusing ? refused() : registry.write(entry)),
    }).open('a');
    tab.send(bootAs('user-a'));
    tab.send(write('kept'));
    await waitFor(() => tab.has('emitted'));
    refusing = true;
    tab.send({ kind: 'wipe' });
    await waitFor(() => tab.has('closed'));
    expect(tab.failures()).toEqual(['wipe']);
    expect(stores.get(DIR)?.writes).toEqual(['kept']);
  });
});

describe('the directory the registry names', () => {
  it('is the same for one user and workspace, another for any other, and names no user', async () => {
    const registry = makeFakeRegistry();
    const { dataDir: _dir, ...boot } = bootAs('user-a');
    const named = async (more: Partial<TabBootRequest>) =>
      (await registry.open({ ...boot, ...more })).entry.dataDir;
    const first = await named({});
    expect(first).toMatch(/^idb:\/\/statebloom-[0-9a-f-]{36}$/);
    expect(await named({ workspaceId: asWorkspaceId(WS.toUpperCase()) })).toBe(first);
    const others = [
      await named({ userId: 'user-b' }),
      await named({ workspaceId: asWorkspaceId('00000000-0000-4000-8000-000000000001') }),
      await named({ dataDir: DIR }),
    ];
    expect(new Set([first, ...others]).size).toBe(4);
  });

  it('is not needed in memory, where a store has no entry', async () => {
    const registry = makeFakeRegistry();
    const tab = browser(registry).open('a');
    tab.send(bootAs('user-a', { dataDir: 'memory://notes' }));
    await waitFor(() => tab.has('ready'));
    expect(registry.entries).toEqual([]);
    await tab.runtime.dispose();
  });
});
