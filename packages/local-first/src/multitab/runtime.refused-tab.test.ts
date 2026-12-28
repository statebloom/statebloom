// Tabs of two users around a change of the leader: a leader serves a tab only once it has accepted
// that tab's boot. What a tab of another user sent, a sign-out included, never reaches the store, and
// what an accepted tab handed over is never lost, even when that tab closes at once. The store here is
// a plain object that every core opens, and the election lock is granted by hand, so a test decides
// which tab leads next.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { StoreCore, StoreEvent, StoreRequest } from '../protocol.js';
import { SchemaDowngradeError } from '../schema-downgrade.js';
import { OWNER_ERROR_EVENT } from '../store-owner.js';
import { createLeader } from './leader.js';
import { lockName, lockScope } from './names.js';
import type { ChannelMessage, LockManagerLike } from './protocol.js';
import { createMultiTabRuntime } from './runtime.js';
import { createChannelBus, makeFakeLockManager } from './testing.js';

const DIR = 'memory://notes';
const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false };
const REVOKE: StoreRequest = { kind: 'evict', reason: 'revoked', scope: { workspaceId: WS } };
const bootAs = (userId: string, takeOver?: true): Extract<StoreRequest, { kind: 'boot' }> => ({
  kind: 'boot',
  dataDir: DIR,
  userId,
  workspaceId: WS,
  ...(takeOver === undefined ? {} : { takeOver }),
});
const write = (id: string): StoreRequest => ({
  kind: 'emit',
  spec: {
    id,
    entityTable: 'notes',
    entityId: 'note-1',
    change: { title: id },
    expectedRevision: 1,
    auditLabel: 'note.title.update',
    ts: 1,
  },
});

let warn: MockInstance<typeof console.warn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
});

/** Runs the promise chains of the fakes and the runtimes to their end, without a timer. */
async function drain(): Promise<void> {
  for (let i = 0; i < 80; i++) await Promise.resolve();
}

/** One data directory: its user, the writes stored in it, and what any core was asked to do. */
interface Store {
  /** `<user the core booted for>:<request>`, in the order the cores were given them. */
  log: string[];
  owner: string | undefined;
  writes: string[];
}
const storeOf = (owner?: string, writes: string[] = []): Store => ({ log: [], owner, writes });

type BootFault = () => StoreEvent;

/** A core on `store`. `gate` holds its boot back; `fault` answers it with an error instead. */
const coreOn =
  (store: Store, gate: Promise<void> = Promise.resolve(), fault?: BootFault) =>
  (emit: (event: StoreEvent) => void): StoreCore => {
    let user = '';
    return {
      async handle(req) {
        if (req.kind === 'boot') user = req.userId;
        store.log.push(`${user}:${req.kind === 'emit' ? req.spec.id : req.kind}`);
        if (req.kind === 'boot') {
          await gate;
          if (fault) emit(fault());
          else if (store.owner !== undefined && store.owner !== user && !req.takeOver) {
            emit(OWNER_ERROR_EVENT);
          } else {
            if (store.owner !== user) store.writes = [];
            store.owner = user;
            emit(READY);
          }
        } else if (req.kind === 'emit') {
          store.writes.push(req.spec.id);
          emit({ kind: 'emitted', intentId: req.spec.id });
        } else if (req.kind === 'wipe') {
          store.owner = undefined;
          store.writes = [];
          emit({ kind: 'closed' });
        } else if (req.kind === 'dispose') emit({ kind: 'closed' });
      },
      async dispose() {},
    };
  };

/** Opens tabs on `store`; the election lock goes to the tab named to `lead`. */
function browser(store: Store) {
  const bus = createChannelBus();
  const liveness = makeFakeLockManager();
  const candidates = new Map<string, () => Promise<void>>();
  return {
    lead: (clientId: string): void => void candidates.get(clientId)?.(),
    open(clientId: string, options: { fault?: BootFault; gate?: Promise<void> } = {}) {
      const events: StoreEvent[] = [];
      /** Ids of the writes this tab posted to a leader. */
      const handedOver = new Set<string>();
      const channel = bus.open();
      const locks: LockManagerLike = {
        query: () => liveness.query(),
        request(name, lockOptions, callback) {
          if (name !== lockName(lockScope(DIR, WS)))
            return liveness.request(name, lockOptions, callback);
          candidates.set(clientId, callback);
          return new Promise(() => {});
        },
      };
      const runtime = createMultiTabRuntime({
        clientId,
        createCore: coreOn(store, options.gate, options.fault),
        emitToTab: (event) => events.push(event),
        locks,
        openChannel: () => ({
          close: () => channel.close(),
          get onmessage() {
            return channel.onmessage;
          },
          set onmessage(handler) {
            channel.onmessage = handler;
          },
          postMessage(msg: ChannelMessage) {
            if (msg.type === 'req' && msg.req.kind === 'emit') handedOver.add(msg.req.spec.id);
            channel.postMessage(msg);
          },
        }),
      });
      return {
        die: () => channel.close(),
        events,
        failures: () =>
          events.flatMap((e) => (e.kind === 'error' ? [e.context?.['failure'] ?? e.message] : [])),
        handedOver,
        isClosed: () => events.some((e) => e.kind === 'closed'),
        runtime,
        send: (req: StoreRequest) => runtime.handleTabRequest(req),
      };
    },
  };
}

describe('a leader and the requests of a tab it has not accepted', () => {
  function leader(user = 'user-b') {
    const store = storeOf();
    const { promise: gate, resolve: openStore } = Promise.withResolvers<void>();
    const posted: ChannelMessage[] = [];
    const lead = createLeader({
      channel: { close() {}, onmessage: null, postMessage: (m) => posted.push(m) },
      clientId: 'lead',
      createCore: coreOn(store, gate),
      emitToTab: () => {},
      epoch: 1,
    });
    lead.handleTabRequest(bootAs(user, true));
    const send = (clientId: string, req: StoreRequest): void =>
      lead.onChannelMessage({ clientId, req, to: 1, type: 'req' });
    return { lead, openStore, posted, send, store };
  }

  it('gives its core nothing a refused tab sent, before or after the refusal', async () => {
    const { openStore, posted, send, store } = leader('user-b');
    send('tab-a', bootAs('user-a'));
    send('tab-a', write('a-early'));
    send('tab-a', REVOKE);
    openStore();
    await drain();
    send('tab-a', write('a-late'));
    send('tab-a', { kind: 'wipe' });
    await drain();

    expect(store.log).toEqual(['user-b:boot']);
    expect(posted.filter((m) => m.type !== 'leader-announce')).toEqual([
      { clientId: 'tab-a', event: OWNER_ERROR_EVENT, type: 'event' },
    ]);
  });

  it('serves an accepted tab in the order it sent, what came before the answer included', async () => {
    const { openStore, send, store } = leader('user-b');
    send('tab-b', bootAs('user-b'));
    send('tab-b', write('first'));
    send('tab-b', { kind: 'flush' });
    await drain();
    expect(store.log).toEqual(['user-b:boot']);
    openStore();
    await drain();
    send('tab-b', write('second'));
    await drain();

    expect(store.log).toEqual(['user-b:boot', 'user-b:first', 'user-b:flush', 'user-b:second']);
  });

  it.each(['stays open', 'closes too'])(
    'stores the write of a tab that closed before the store was open, when the leader %s',
    async (then) => {
      const { lead, openStore, send, store } = leader('user-b');
      send('tab-b', bootAs('user-b'));
      send('tab-b', write('handed-over'));
      lead.onChannelMessage({ clientId: 'tab-b', type: 'gone' });
      const closed = then === 'closes too' ? lead.dispose() : undefined;
      openStore();
      await closed;
      await drain();

      expect(store.writes).toEqual(['handed-over']);
      expect(store.log.includes('user-b:dispose')).toBe(then === 'closes too');
    }
  );

  it('does not wipe its store for a takeover boot of a tab that has closed', async () => {
    const { lead, openStore, send, store } = leader('user-b');
    send('tab-c', bootAs('user-c', true));
    lead.onChannelMessage({ clientId: 'tab-c', type: 'gone' });
    openStore();
    await drain();
    expect(store.log).toEqual(['user-b:boot']);
  });

  it('drops a request of a tab that never sent a boot, with a warning', async () => {
    const { openStore, send, store } = leader('user-b');
    send('tab-x', { kind: 'wipe' });
    openStore();
    await drain();
    send('tab-x', write('x'));
    await drain();

    expect(store.log).toEqual(['user-b:boot']);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('a sign-out held by a tab of user A', () => {
  /** A's leader dies with a sign-out of A's other tab unheard, and B's takeover is waiting. */
  async function heldSignOut(boot = bootAs('user-a')) {
    const store = storeOf('user-a', ['a-write']);
    const tabs = browser(store);
    const a1 = tabs.open('a1');
    a1.send(bootAs('user-a'));
    tabs.lead('a1');
    await drain();
    const a2 = tabs.open('a2');
    a2.send(boot);
    await drain();
    expect(a2.events.some((e) => e.kind === 'ready')).toBe(true);
    a1.die();
    a2.send({ kind: 'wipe' });
    const b = tabs.open('b');
    b.send(bootAs('user-b', true));
    await drain();
    return { a2, b, store, tabs };
  }

  it.each([
    ['an ordinary boot', bootAs('user-a')],
    // The choice to replace another user's store was made for the store as it was then.
    ['a boot that once took the store over', bootAs('user-a', true)],
  ])('does not reach the store B owns by then, and settles, after %s', async (_name, boot) => {
    const { a2, b, store, tabs } = await heldSignOut(boot);
    store.log = [];
    tabs.lead('b');
    b.send(write('b-write'));
    await drain();

    expect(store).toEqual({
      log: ['user-b:boot', 'user-b:b-write'],
      owner: 'user-b',
      writes: ['b-write'],
    });
    expect(b.failures()).toEqual([]);
    expect(b.isClosed()).toBe(false);
    expect(a2.isClosed()).toBe(true); // resolves `wipe()`
    expect(a2.failures()).not.toContain('wipe'); // which would make it reject
    await b.runtime.dispose();
  });

  it('is not run by that tab itself when it leads a store B owns by then', async () => {
    const { a2, store, tabs } = await heldSignOut();
    Object.assign(store, { log: [], owner: 'user-b', writes: ['b-write'] }); // B came and went unseen
    tabs.lead('a2');
    await drain();

    expect(store).toEqual({
      log: ['user-a:boot', 'user-a:dispose'],
      owner: 'user-b',
      writes: ['b-write'],
    });
    expect(a2.isClosed()).toBe(true);
    expect(a2.failures()).toEqual(['store-owner']);
  });

  it('rejects when that tab leads and cannot open the store, whose user is then unknown', async () => {
    const store = storeOf('user-b', ['b-write']);
    const tabs = browser(store);
    const a = tabs.open('a', { fault: () => ({ kind: 'error', message: 'disk I/O error' }) });
    a.send(bootAs('user-a'));
    a.send({ kind: 'wipe' });
    tabs.lead('a');
    await drain();

    expect(store).toEqual({
      log: ['user-a:boot', 'user-a:dispose'],
      owner: 'user-b',
      writes: ['b-write'],
    });
    expect(a.failures()).toEqual(['disk I/O error', 'wipe']);
    expect(a.isClosed()).toBe(true);
  });

  it('is left to the next leader by one that cannot open the store, and closes no tab of B', async () => {
    const store = storeOf('user-b', ['b-write']);
    const tabs = browser(store);
    const a1 = tabs.open('a1', { fault: () => ({ kind: 'error', message: 'disk I/O error' }) });
    a1.send(bootAs('user-a'));
    tabs.lead('a1');
    const a2 = tabs.open('a2');
    a2.send(bootAs('user-a'));
    const b = tabs.open('b');
    b.send(bootAs('user-b'));
    await drain();
    a2.send({ kind: 'wipe' });
    await drain();
    expect(a1.isClosed()).toBe(true);
    expect(a2.isClosed()).toBe(false);
    tabs.lead('b');
    await drain();

    expect(store).toEqual({
      log: ['user-a:boot', 'user-a:dispose', 'user-b:boot'],
      owner: 'user-b',
      writes: ['b-write'],
    });
    expect(a2.isClosed()).toBe(true);
    expect(a2.failures()).toEqual(['disk I/O error', 'store-owner']);
    expect(b.isClosed()).toBe(false);
    await b.runtime.dispose();
  });

  it('still runs in a tab whose older bundle is refused: the store is that user’s', async () => {
    const store = storeOf('user-a', ['a-write']);
    const tabs = browser(store);
    const { failure, message } = new SchemaDowngradeError();
    const a = tabs.open('a', {
      fault: () => ({ kind: 'error', message, context: { failure } }),
    });
    a.send(bootAs('user-a'));
    a.send({ kind: 'wipe' });
    tabs.lead('a');
    await drain();

    expect(store).toEqual({ log: ['user-a:boot', 'user-a:wipe'], owner: undefined, writes: [] });
    expect(a.failures()).toEqual([failure]);
    expect(a.isClosed()).toBe(true);
  });
});

/** Every order of the steps of `sequences` that keeps each sequence's own order. */
function* interleavings<T>(sequences: readonly (readonly T[])[]): Generator<T[]> {
  if (sequences.every((sequence) => sequence.length === 0)) yield [];
  for (const [i, [step, ...rest]] of sequences.entries()) {
    if (step === undefined) continue;
    for (const later of interleavings(sequences.with(i, rest))) yield [step, ...later];
  }
}

// B takes the store of A over while a second tab of each user boots, writes and leaves.
describe('tabs of two users, in every order of their steps', () => {
  type Step = 'lock' | 'open' | `${'a' | 'b2'} ${'boot' | 'write' | 'wipe' | 'gone'}`;
  const leads: Step[] = ['lock', 'open']; // B gets the lock; its core opens the store and it judges
  const ofB: Step[] = ['b2 boot', 'b2 write', 'b2 gone'];
  const ofA: Record<string, Step[]> = {
    'closes with a write': ['a boot', 'a write', 'a gone'],
    'signs out with a write': ['a boot', 'a write', 'a wipe'],
  };

  async function run(order: readonly Step[], settleBetween: boolean) {
    const store = storeOf('user-a', ['a-stored']);
    const tabs = browser(store);
    const { promise: gate, resolve: open } = Promise.withResolvers<void>();
    const b = tabs.open('b', { gate });
    b.send(bootAs('user-b', true));
    const a = tabs.open('a');
    const b2 = tabs.open('b2');
    const steps: Record<Step, () => void> = {
      'a boot': () => a.send(bootAs('user-a')),
      'a gone': () => a.send({ kind: 'dispose' }),
      'a wipe': () => a.send({ kind: 'wipe' }),
      'a write': () => a.send(write('a-write')),
      'b2 boot': () => b2.send(bootAs('user-b')),
      'b2 gone': () => b2.send({ kind: 'dispose' }),
      'b2 wipe': () => {},
      'b2 write': () => b2.send(write('b2-write')),
      lock: () => tabs.lead('b'),
      open,
    };
    for (const step of order) {
      steps[step]();
      if (settleBetween) await drain();
    }
    await drain();
    const seen = {
      aClosed: a.isClosed(),
      bFailures: b.failures(),
      log: [...store.log],
      owner: store.owner,
      writes: store.writes,
    };
    const expected = {
      aClosed: true,
      bFailures: [],
      log: ['user-b:boot', ...[...b2.handedOver].map((id) => `user-b:${id}`)],
      owner: 'user-b',
      writes: [...b2.handedOver],
    };
    await b.runtime.dispose();
    return { expected, handedOver: b2.handedOver.size, seen };
  }

  it.each(Object.keys(ofA))(
    'nothing of A reaches the store and no write of B is lost, when A %s',
    async (name) => {
      let handedOver = 0;
      let orders = 0;
      for (const order of interleavings<Step>([leads, ofA[name] ?? [], ofB])) {
        for (const settleBetween of [true, false]) {
          const { expected, handedOver: count, seen } = await run(order, settleBetween);
          expect(seen, `${order.join(', ')} (settled between: ${settleBetween})`).toEqual(expected);
          handedOver += count;
          orders += 1;
        }
      }
      expect(orders).toBe(1120);
      expect(handedOver).toBeGreaterThan(0); // the invariant on B's writes was exercised
      expect(warn).not.toHaveBeenCalled(); // no tab sent anything ahead of its boot
    }
  );
});
