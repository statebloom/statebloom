// Client liveness in the leader. A tab that dies never posts `gone`; if the leader kept it in
// `clients`, every later teardown evict would be skipped and the dead tab's subscriptions would keep
// running in the core. A follower holds a per-client Web Lock and advertises it in `hello`; the
// leader probes `locks.query()` and drops a client whose lock is no longer held.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreCore, StoreEvent, StoreRequest } from '../protocol.js';
import { createLeader, LIVENESS_PROBE_MS, TABS_CLOSE_TIMEOUT_MS } from './leader.js';
import type { ChannelLike, ChannelMessage, LockManagerLike } from './protocol.js';
import { clientLockName } from './names.js';
import { prefixSub } from './protocol.js';
import { createMultiTabRuntime } from './runtime.js';
import { bootTabs, createChannelBus, makeFakeLockManager, readyAtBoot } from './testing.js';

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const DIR = 'idb://ws';
const TEN_MINUTES = 10 * 60_000;
const TEARDOWN: StoreRequest = { kind: 'evict', reason: 'teardown', scope: { workspaceId: WS } };
const SUB = (id: string): StoreRequest => ({
  kind: 'subscribe',
  subscriptionId: id,
  projection: 'task-window',
  params: { workspaceId: WS },
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Hold `name` on `locks` until the returned function is called (the holder's tab dies). */
async function holdLock(locks: LockManagerLike, name: string): Promise<() => void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  void locks.request(name, { mode: 'exclusive' }, () => promise);
  await vi.advanceTimersByTimeAsync(0);
  return resolve;
}

function leaderWithLocks(locks: LockManagerLike) {
  const handled: StoreRequest[] = [];
  const leader = createLeader({
    channel: { close() {}, onmessage: null, postMessage: () => {} },
    clientId: 'tab-a',
    createCore: readyAtBoot(() => ({
      handle: async (req) => {
        handled.push(req);
      },
      dispose: async () => {},
    })),
    emitToTab: () => {},
    epoch: 1,
    locks,
  });
  return { handled, leader };
}

const kinds = (handled: StoreRequest[]): string[] => handled.map((r) => r.kind);

describe('createLeader client liveness', () => {
  it('drops a client whose liveness lock was freed without a `gone`, unsubscribes it, and honours a later teardown evict', async () => {
    const locks = makeFakeLockManager();
    const lock = clientLockName(DIR, 'tab-b');
    const crash = await holdLock(locks, lock);
    const { handled, leader } = leaderWithLocks(locks);
    await bootTabs(leader, ['tab-b']);
    leader.onChannelMessage({ type: 'hello', clientId: 'tab-b', livenessLock: lock });
    leader.onChannelMessage({ type: 'req', clientId: 'tab-b', req: SUB('sub-1') });

    crash(); // tab-b is killed: the browser frees its lock, and no `gone` is ever posted
    await vi.advanceTimersByTimeAsync(LIVENESS_PROBE_MS);
    leader.handleTabRequest(TEARDOWN);
    await vi.advanceTimersByTimeAsync(0);

    expect(handled).toContainEqual({
      kind: 'unsubscribe',
      subscriptionId: prefixSub('tab-b', 'sub-1'),
    });
    expect(kinds(handled)).toContain('evict');
    await leader.dispose();
  });

  it('never drops a live client that stays silent far past the probe interval', async () => {
    const locks = makeFakeLockManager();
    const lock = clientLockName(DIR, 'tab-b');
    await holdLock(locks, lock); // alive, or frozen in the background: either way the lock is held
    const { handled, leader } = leaderWithLocks(locks);
    await bootTabs(leader, ['tab-b']);
    leader.onChannelMessage({ type: 'hello', clientId: 'tab-b', livenessLock: lock });
    leader.onChannelMessage({ type: 'req', clientId: 'tab-b', req: SUB('sub-1') });

    await vi.advanceTimersByTimeAsync(TEN_MINUTES); // no request from tab-b for ten minutes
    leader.handleTabRequest(TEARDOWN);
    leader.handleTabRequest({ kind: 'evict', reason: 'revoked', scope: { workspaceId: WS } });
    await vi.advanceTimersByTimeAsync(0);

    // Only the subscribe and the revoked evict reached the core: tab-b kept its subscription, and
    // the teardown evict was skipped because tab-b is still attached.
    expect(handled.map((r) => (r.kind === 'evict' ? r.reason : r.kind))).toEqual([
      'subscribe',
      'revoked',
    ]);
    await leader.dispose();
  });

  it('never drops a client whose hello advertised no liveness lock (an older build)', async () => {
    const locks = makeFakeLockManager();
    const lock = clientLockName(DIR, 'tab-b');
    const crash = await holdLock(locks, lock);
    const { handled, leader } = leaderWithLocks(locks);
    await bootTabs(leader, ['tab-b', 'tab-c']);
    leader.onChannelMessage({ type: 'hello', clientId: 'tab-b', livenessLock: lock });
    // tab-c runs a build without liveness locks: a bare hello, and it holds no liveness lock.
    leader.onChannelMessage({ type: 'hello', clientId: 'tab-c' });
    leader.onChannelMessage({ type: 'req', clientId: 'tab-c', req: SUB('sub-1') });

    crash();
    await vi.advanceTimersByTimeAsync(TEN_MINUTES);
    leader.handleTabRequest(TEARDOWN);
    await vi.advanceTimersByTimeAsync(0);

    // tab-b (probed, dead) is gone, but tab-c is kept: its subscription stays and the teardown
    // evict is still skipped on its account.
    expect(kinds(handled)).toEqual(['subscribe']);
    await leader.dispose();
  });
});

describe('a leader that wiped the store', () => {
  async function wipedWith(lock: string) {
    const locks = makeFakeLockManager();
    const letGo = await holdLock(locks, lock);
    const onEnd = vi.fn();
    const leader = createLeader({
      channel: { close() {}, onmessage: null, postMessage: () => {} },
      clientId: 'tab-a',
      createCore: readyAtBoot(() => ({ handle: async () => {}, dispose: async () => {} })),
      emitToTab: () => {},
      locks,
      onEnd,
    });
    leader.handleTabRequest({
      kind: 'boot',
      dataDir: 'memory://ws',
      userId: 'user-a',
      workspaceId: WS,
    });
    leader.handleTabRequest({ kind: 'wipe' });
    await vi.advanceTimersByTimeAsync(TABS_CLOSE_TIMEOUT_MS - 1);
    return { letGo, onEnd };
  }

  it('goes on leading until the other tabs of the store let go of their locks', async () => {
    const { letGo, onEnd } = await wipedWith(clientLockName('memory://ws', 'tab-b'));
    expect(onEnd).not.toHaveBeenCalled();
    letGo();
    await vi.advanceTimersByTimeAsync(0);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('stops waiting for a tab that does not answer', async () => {
    const { onEnd } = await wipedWith(clientLockName('memory://ws', 'tab-b'));
    expect(onEnd).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('does not wait for the tabs of another store', async () => {
    const { onEnd } = await wipedWith(clientLockName('memory://other', 'tab-b'));
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

describe('createMultiTabRuntime client liveness end to end', () => {
  const recordingCore =
    (handled: StoreRequest[]) =>
    (emit: (event: StoreEvent) => void): StoreCore => ({
      async handle(req) {
        handled.push(req);
        if (req.kind === 'boot')
          emit({ kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false });
      },
      async dispose() {},
    });

  /** Tab A leads, tab B follows with a subscription; B's channel can be made to lose its `gone`. */
  async function twoTabs() {
    const bus = createChannelBus();
    const locks = makeFakeLockManager();
    const handledA: StoreRequest[] = [];
    let crashed = false;
    const rawB = bus.open();
    const channelB: ChannelLike = {
      get onmessage() {
        return rawB.onmessage;
      },
      set onmessage(fn) {
        rawB.onmessage = fn;
      },
      close: () => rawB.close(),
      postMessage(msg: ChannelMessage) {
        if (crashed && msg.type === 'gone') return; // a killed tab never gets to say goodbye
        rawB.postMessage(msg);
      },
    };
    const a = createMultiTabRuntime({
      channel: bus.open(),
      clientId: 'tab-a',
      createCore: recordingCore(handledA),
      dataDir: DIR,
      emitToTab: () => {},
      locks,
    });
    const b = createMultiTabRuntime({
      channel: channelB,
      clientId: 'tab-b',
      createCore: recordingCore([]),
      dataDir: DIR,
      emitToTab: () => {},
      locks,
    });
    for (const tab of [a, b]) {
      tab.handleTabRequest({ kind: 'boot', dataDir: DIR, userId: 'user-a', workspaceId: WS });
    }
    await vi.advanceTimersByTimeAsync(0);
    b.handleTabRequest(SUB('sub-1'));
    await vi.advanceTimersByTimeAsync(0);
    return {
      a,
      handledA,
      async crashB() {
        crashed = true;
        await b.dispose(); // frees B's locks; its `gone` is lost on the way
      },
    };
  }

  it('a follower killed without `gone` is dropped and a teardown evict then reaches the core', async () => {
    const tabs = await twoTabs();
    expect(tabs.handledA).toContainEqual(
      expect.objectContaining({ kind: 'subscribe', subscriptionId: prefixSub('tab-b', 'sub-1') })
    );

    await tabs.crashB();
    await vi.advanceTimersByTimeAsync(LIVENESS_PROBE_MS);
    tabs.a.handleTabRequest(TEARDOWN);
    await vi.advanceTimersByTimeAsync(0);

    expect(tabs.handledA).toContainEqual({
      kind: 'unsubscribe',
      subscriptionId: prefixSub('tab-b', 'sub-1'),
    });
    expect(kinds(tabs.handledA)).toContain('evict');
    await tabs.a.dispose();
  });

  it('a live follower silent for ten minutes stays attached', async () => {
    const tabs = await twoTabs();
    await vi.advanceTimersByTimeAsync(TEN_MINUTES);
    tabs.a.handleTabRequest(TEARDOWN);
    await vi.advanceTimersByTimeAsync(0);

    expect(kinds(tabs.handledA)).not.toContain('unsubscribe');
    expect(kinds(tabs.handledA)).not.toContain('evict');
    await tabs.a.dispose();
  });
});
