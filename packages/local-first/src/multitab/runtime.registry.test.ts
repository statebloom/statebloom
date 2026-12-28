// What the registry of stores tells a tab that was not looking: that its store was wiped, that a wipe
// was cut short, and whose store a directory holds that cannot be opened. And `wipeUser`, which marks
// every store of a user there, with and without tabs that have them open. The election lock is granted
// by hand and one tab's messages can be held back, so a test decides which of the two arrives first.
// The directory is a plain object behind a stubbed `indexedDB`, which is all `removeDataDir` uses.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreCore, StoreEvent, StoreRequest, TabBootRequest } from '../protocol.js';
import { StoreRegistryError } from '../store-registry-error.js';
import { storeRegistry, type StoreEntry, type StoreRegistry } from '../store-registry.js';
import { OWNER_ERROR_EVENT, WORKSPACE_ERROR_EVENT } from '../store-owner.js';
import { WIPE_USER_TIMEOUT_MS, wipeStoresOf, WipeUserError } from '../user-stores.js';
import { channelName, lockName } from './names.js';
import type { ChannelLike, LockManagerLike } from './protocol.js';
import { createMultiTabRuntime } from './runtime.js';
import { createChannelBus, makeFakeLockManager, makeFakeRegistry, waitFor } from './testing.js';

const DIR = 'idb://notes';
const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const OTHER_WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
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
  /** The one workspace whose boot the store takes; absent where a test does not ask. */
  workspaceId?: string;
  writes: string[];
}

/** The origin's stores by data directory, and what was done to them, in order. */
let stores: Map<string, Store>;
let log: string[];
let removalFails: boolean;
/** Where the worker stops for good, as a killed one does: what it called there never settles. */
let stopsIn: 'core wipe' | 'core wipe, dropped' | 'removal' | undefined;

beforeEach(() => {
  stores = new Map();
  log = [];
  removalFails = false;
  stopsIn = undefined;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('indexedDB', {
    deleteDatabase(name: string) {
      const request = { error: new Error('refused'), onerror() {}, onsuccess() {} };
      queueMicrotask(() => {
        if (stopsIn === 'removal') return;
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
          } else if (store.workspaceId !== undefined && store.workspaceId !== req.workspaceId) {
            emit(WORKSPACE_ERROR_EVENT);
          } else {
            stores.set(dir, store.owner === req.userId ? store : { owner: req.userId, writes: [] });
            emit(READY);
          }
        } else if (req.kind === 'emit') {
          stores.get(dir)?.writes.push(req.spec.id);
          emit({ kind: 'emitted', intentId: req.spec.id });
        } else if (req.kind === 'wipe') {
          if (stopsIn === 'core wipe') await new Promise(() => {});
          stores.set(dir, { writes: [] });
          if (stopsIn === 'core wipe, dropped') await new Promise(() => {});
          emit({ kind: 'closed' });
        } else if (req.kind === 'dispose') emit({ kind: 'closed' });
      },
      async dispose() {},
    };
  };

/** Opens tabs of one browser. With `byHand`, `lead` grants the election lock of {@link DIR}. */
function browser(registry: StoreRegistry, byHand = false) {
  const buses = new Map<string, { open(): ChannelLike }>();
  const openChannel = (name: string): ChannelLike => {
    const bus = buses.get(name) ?? createChannelBus();
    buses.set(name, bus);
    return bus.open();
  };
  const locks = makeFakeLockManager();
  const candidates = new Map<string, () => Promise<void>>();
  return {
    lead: (name: string): void => void candidates.get(name)?.(),
    locks,
    openChannel,
    /** `wipeUser`, called in a page that has no store open. */
    wipeUser: (userId: string) => wipeStoresOf(userId, { locks, openChannel, registry }),
    open(name: string, cannotOpen = false) {
      const events: StoreEvent[] = [];
      let channel: ChannelLike | undefined;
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
        openChannel(channelOf) {
          const own = openChannel(channelOf);
          channel = own;
          return {
            close: () => own.close(),
            get onmessage() {
              return own.onmessage;
            },
            set onmessage(handler) {
              own.onmessage = (e) => {
                if (holding) held.push(e);
                else handler?.(e);
              };
            },
            postMessage: (msg) => own.postMessage(msg),
          };
        },
        registry,
      });
      return {
        die: () => channel?.close(),
        failures: () =>
          events.flatMap((e) => (e.kind === 'error' ? [e.context?.['failure'] ?? e.message] : [])),
        has: (kind: StoreEvent['kind']) => events.some((e) => e.kind === kind),
        /** Holds back the messages of the other tabs, as in a tab whose worker does not run. */
        hold: () => (holding = true),
        release() {
          holding = false;
          for (const e of held.splice(0)) channel?.onmessage?.(e);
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
  const never = new Promise<never>(() => {});
  const stopping = (at: typeof stopsIn) => (registry: StoreRegistry) => {
    stopsIn = at;
    return registry;
  };
  const steps: Record<string, (registry: StoreRegistry) => StoreRegistry> = {
    'after the mark, before anything is deleted': (registry) => ({
      ...registry,
      async write(entry) {
        const isStored = await registry.write(entry);
        return entry.state === 'wiping' ? never : isStored;
      },
    }),
    "during the core's wipe, before its transaction": stopping('core wipe'),
    "during the core's wipe, with the tables dropped": stopping('core wipe, dropped'),
    'during the removal of the directory': stopping('removal'),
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
    stopsIn = undefined;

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

describe('wipeUser', () => {
  const OTHER_WS = asWorkspaceId('00000000-0000-4000-8000-000000000001');
  const THIRD_WS = asWorkspaceId('00000000-0000-4000-8000-000000000002');
  /** A boot of a store whose directory the library names. */
  const unnamed = (userId: string, workspaceId = OTHER_WS): TabBootRequest => ({
    kind: 'boot',
    userId,
    workspaceId,
  });

  /** Stores of `user-a` in two directories, each with an unsent write and no tab. */
  async function twoStores() {
    const registry = makeFakeRegistry();
    const tabs = browser(registry);
    for (const boot of [bootAs('user-a'), unnamed('user-a')]) {
      const tab = tabs.open(crypto.randomUUID());
      tab.send(boot);
      tab.send(write('secret'));
      await waitFor(() => tab.has('emitted'));
      await tab.runtime.dispose();
    }
    log = [];
    return registry;
  }

  it('removes every store of the user, open, closed or impossible to open, and no other', async () => {
    const registry = makeFakeRegistry();
    const tabs = browser(registry);
    const leader = tabs.open('leader');
    leader.send(bootAs('user-a'));
    await waitFor(() => leader.has('ready'));
    const follower = tabs.open('follower');
    follower.send(bootAs('user-a'));
    const closed = tabs.open('closed');
    closed.send(unnamed('user-a'));
    await waitFor(() => follower.has('ready') && closed.has('ready'));
    await closed.runtime.dispose();
    const broken = tabs.open('broken', true);
    broken.send(unnamed('user-a', THIRD_WS));
    const other = tabs.open('other');
    other.send(unnamed('user-b'));
    await waitFor(() => other.has('ready') && broken.failures().length > 0);
    expect(registry.entries).toHaveLength(4);

    await tabs.wipeUser('user-a');
    await settle();

    expect([...stores.values()]).toEqual([{ owner: 'user-b', writes: [] }]);
    expect(registry.entries).toEqual([
      expect.objectContaining({ ownerKey: 'key of user-b', state: 'open' }),
    ]);
    expect(leader.failures()).toEqual(['store-wiped']);
    expect(follower.failures()).toEqual(['store-wiped']);
    expect(broken.failures()).toEqual(['disk I/O error', 'store-wiped']);
    expect([leader, follower, broken].map((tab) => tab.has('closed'))).toEqual([true, true, true]);
    other.send(write('kept'));
    await waitFor(() => other.has('emitted'));
    expect(other.failures()).toEqual([]);
    expect([...stores.values()]).toEqual([{ owner: 'user-b', writes: ['kept'] }]);
  });

  it('leaves a directory the application named alone until a boot has said whose it is', async () => {
    const registry = makeFakeRegistry();
    await registry.open(bootAs('user-a')); // the boot was stopped before the store opened
    stores.set(DIR, { owner: 'user-b', writes: ['b-write'] });
    await browser(registry).wipeUser('user-a');
    expect(log).toEqual([]);
    expect(registry.entries).toEqual([expect.objectContaining({ ownerKey: '', state: 'open' })]);
  });

  // The page stops for good at the step: that call never settles.
  const never = new Promise<never>(() => {});
  const steps: Record<string, (registry: StoreRegistry) => StoreRegistry> = {
    'the mark': (registry) => ({
      ...registry,
      async markUser(userId) {
        await registry.markUser(userId);
        return never;
      },
    }),
    'the first directory': (registry) => ({ ...registry, remove: () => never }),
    'the first store': (registry) => ({
      ...registry,
      async remove(dataDir) {
        await registry.remove(dataDir);
        await never;
      },
    }),
    'the second directory': (registry) => {
      let removed = 0;
      return {
        ...registry,
        remove: (dataDir) => (removed++ === 0 ? registry.remove(dataDir) : never),
      };
    },
  };

  it.each(Object.keys(steps))('stopped after %s, is finished by the next call', async (step) => {
    const registry = await twoStores();
    void browser(steps[step]?.(registry) ?? registry).wipeUser('user-a');
    await settle();
    expect(registry.entries.length).toBeGreaterThan(0);
    expect(new Set(registry.entries.map((entry) => entry.state))).toEqual(new Set(['wiping']));

    await browser(registry).wipeUser('user-a'); // the stopped page's locks are free
    expect(stores.size).toBe(0);
    expect(registry.entries).toEqual([]);
  });

  it.each(Object.keys(steps))(
    'stopped after %s, is finished by the next boot of each store',
    async (step) => {
      const registry = await twoStores();
      void browser(steps[step]?.(registry) ?? registry).wipeUser('user-a');
      await settle();

      const tabs = browser(registry);
      for (const boot of [bootAs('user-a'), unnamed('user-a')]) {
        const tab = tabs.open(crypto.randomUUID());
        tab.send(boot);
        await waitFor(() => tab.has('ready'));
        expect(tab.failures()).toEqual([]);
      }
      expect([...stores.values()]).toEqual([
        { owner: 'user-a', writes: [] },
        { owner: 'user-a', writes: [] },
      ]);
      expect(registry.entries.map((entry) => entry.state)).toEqual(['open', 'open']);
    }
  );

  it('stopped before it asked an open tab, is finished by a boot, which closes that tab', async () => {
    const registry = makeFakeRegistry();
    const tabs = browser(registry);
    const old = tabs.open('old');
    old.send(bootAs('user-a'));
    old.send(write('secret'));
    await waitFor(() => old.has('emitted'));
    await registry.markUser('user-a');

    const next = tabs.open('next');
    next.send(bootAs('user-a'));
    await waitFor(() => next.has('ready'));
    expect(old.failures()).toEqual(['store-wiped']);
    expect(next.failures()).toEqual([]);
    expect(stores.get(DIR)).toEqual({ owner: 'user-a', writes: [] });
  });

  it.each(['with a tab open', 'with none'])('called by two pages at once, %s', async (tabsOpen) => {
    const registry = await twoStores();
    const tabs = browser(registry);
    const tab = tabs.open('a');
    if (tabsOpen === 'with a tab open') {
      tab.send(bootAs('user-a'));
      await waitFor(() => tab.has('ready'));
    }
    await Promise.all([tabs.wipeUser('user-a'), tabs.wipeUser('user-a')]);
    expect(stores.size).toBe(0);
    expect(registry.entries).toEqual([]);
  });

  it.each(['before', 'after'])(
    'lets the user sign in again, with a boot made %s it is done',
    async (order) => {
      const registry = await twoStores();
      const tabs = browser(registry);
      const wiped = tabs.wipeUser('user-a');
      if (order === 'after') await wiped;
      const next = tabs.open('next');
      next.send(bootAs('user-a'));
      await waitFor(() => next.has('ready'));
      await wiped;
      expect(next.failures()).toEqual([]);
      expect([...stores.values()]).toEqual([{ owner: 'user-a', writes: [] }]);
      expect(registry.entries).toEqual([expect.objectContaining({ state: 'open' })]);
    }
  );

  it('says how many are left when a tab hangs, which removes its store once it wakes up', async () => {
    const registry = await twoStores();
    const tabs = browser(registry);
    const hung = tabs.open('hung');
    hung.send(bootAs('user-a'));
    await waitFor(() => hung.has('ready'));
    hung.hold();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const outcome = tabs.wipeUser('user-a').catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(WIPE_USER_TIMEOUT_MS);
    vi.useRealTimers();
    const error = await outcome;
    expect(error).toBeInstanceOf(WipeUserError);
    expect(error).toMatchObject({ failure: 'stores-left', left: 1 });
    expect([...stores.keys()]).toEqual([DIR]);
    expect(registry.entries).toEqual([expect.objectContaining({ dataDir: DIR, state: 'wiping' })]);

    hung.release();
    await waitFor(() => hung.has('closed'));
    expect(hung.failures()).toEqual(['store-wiped']);
    expect(stores.size).toBe(0);
    expect(registry.entries).toEqual([]);
  });

  it.each(['with a tab open', 'with none'])(
    'rejects when a directory cannot be removed, and the next call removes it: %s',
    async (tabsOpen) => {
      const registry = await twoStores();
      const tabs = browser(registry);
      const tab = tabs.open('a');
      if (tabsOpen === 'with a tab open') {
        tab.send(bootAs('user-a'));
        await waitFor(() => tab.has('ready'));
      }
      removalFails = true;
      await expect(tabs.wipeUser('user-a')).rejects.toMatchObject({ left: 2 });
      expect(registry.entries.map((entry) => entry.state)).toEqual(['wiping', 'wiping']);
      removalFails = false;
      await tabs.wipeUser('user-a');
      expect(stores.size).toBe(0);
      expect(registry.entries).toEqual([]);
    }
  );

  it('reaches a tab that is just getting the lead', async () => {
    const registry = makeFakeRegistry();
    let wiped: Promise<void> | undefined;
    const tabs = browser(registry);
    const tab = createMultiTabRuntime({
      clientId: 'late',
      createCore: coreOf('late', false),
      emitToTab: (event) => events.push(event),
      locks: tabs.locks,
      openChannel: tabs.openChannel,
      registry: {
        ...registry,
        async read(dataDir) {
          const found = await registry.read(dataDir);
          // The mark and the message come after the look, and before the tab goes on with it.
          if (wiped === undefined) {
            wiped = tabs.wipeUser('user-a');
            await settle();
          }
          return found;
        },
      },
    });
    const events: StoreEvent[] = [];
    tab.handleTabRequest(unnamed('user-a'));
    await waitFor(() => events.some((event) => event.kind === 'closed'));
    await wiped;
    expect(events).toContainEqual(
      expect.objectContaining({ context: { failure: 'store-wiped' }, kind: 'error' })
    );
    expect(stores.size).toBe(0);
    expect(registry.entries).toEqual([]);
  });

  it('is not undone by another user who is taking the store over', async () => {
    const registry = makeFakeRegistry();
    const first = browser(registry).open('first');
    first.send(bootAs('user-a'));
    await waitFor(() => first.has('ready'));
    await first.runtime.dispose();
    const taking = browser({
      ...registry,
      async write(entry) {
        await registry.markUser('user-a'); // the page of user A is stopped here
        return registry.write(entry);
      },
    }).open('taking');
    taking.send(bootAs('user-b', { takeOver: true }));
    await waitFor(() => taking.has('closed'));

    expect(taking.has('ready')).toBe(false);
    expect(taking.failures()).toEqual(['store-wiped']);
    expect(stores.size).toBe(0);
    expect(registry.entries).toEqual([]);
  });

  it('deletes nothing in a store the registry does not mark, whoever posts the message', async () => {
    const registry = makeFakeRegistry();
    const tabs = browser(registry);
    const tab = tabs.open('a');
    tab.send(bootAs('user-a'));
    await waitFor(() => tab.has('ready'));
    const [entry] = registry.entries;
    tabs
      .openChannel(channelName(DIR))
      .postMessage({ storeId: entry?.storeId ?? '', type: 'wiping' });
    await settle();
    expect(tab.failures()).toEqual([]);
    expect(registry.entries).toEqual([entry]);
  });

  it('deletes nothing when the browser refuses the registry', async () => {
    const registry = await twoStores();
    const refusing = browser({
      ...registry,
      markUser: () => Promise.reject(new StoreRegistryError()),
    });
    await expect(refusing.wipeUser('user-a')).rejects.toBeInstanceOf(StoreRegistryError);
    expect(log).toEqual([]);
    expect(stores.size).toBe(2);
  });
});

describe('the owner the registry names', () => {
  async function signOutOfUnopenable(owner: string, workspaceId = WS) {
    const registry = makeFakeRegistry();
    const { entry } = await registry.open(bootAs(owner, { workspaceId }));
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

  it.each([
    ['another user’s', 'user-b', WS],
    ['of another workspace', 'user-a', OTHER_WS],
  ])('keeps such a store when it is %s', async (_whose, owner, workspaceId) => {
    const { registry, tab } = await signOutOfUnopenable(owner, workspaceId);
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

  it('keeps the workspace of the store when it refuses a boot of another', async () => {
    const registry = makeFakeRegistry();
    stores.set(DIR, { owner: 'user-a', workspaceId: WS, writes: ['stored'] });
    const first = browser(registry).open('first');
    first.send(bootAs('user-a'));
    await waitFor(() => first.has('ready'));
    await first.runtime.dispose();
    const [entry] = registry.entries;

    const second = browser(registry).open('second');
    second.send(bootAs('user-a', { workspaceId: OTHER_WS }));
    await waitFor(() => second.has('closed'));
    expect(second.failures()).toEqual(['store-workspace']);
    expect(registry.entries).toEqual([entry]);
    expect(entry).toMatchObject({ ownerKey: 'key of user-a', workspaceId: WS });
    expect(stores.get(DIR)?.writes).toEqual(['stored']);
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

  it('opens for each workspace of a user, in tabs that lead side by side', async () => {
    const registry = makeFakeRegistry();
    const tabs = browser(registry);
    const { dataDir: _dir, ...boot } = bootAs('user-a');
    const opened = [WS, OTHER_WS].map((workspaceId, i) => {
      const tab = tabs.open(`tab-${i}`);
      tab.send({ ...boot, workspaceId });
      return tab;
    });
    await waitFor(() => opened.every((tab) => tab.has('ready')));
    expect(opened.map((tab) => tab.failures())).toEqual([[], []]);
    expect(log.toSorted()).toEqual(['tab-0:boot', 'tab-1:boot']);
    expect(stores.size).toBe(2);
    for (const { runtime } of opened) await runtime.dispose();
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
