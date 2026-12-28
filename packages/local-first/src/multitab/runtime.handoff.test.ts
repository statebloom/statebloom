// A follower that is promoted to leader drops the relay it forwarded through. A sync it had
// forwarded to the old leader and not yet seen acked can no longer be acked by anyone, so the
// promoted tab must fail it rather than leave the tab's applyChanges waiting forever.
import { asWorkspaceId } from '@statebloom/core';
import { describe, expect, it, vi } from 'vitest';
import type { StoreCore, StoreEvent, StoreRequest } from '../protocol.js';
import type { LockManagerLike } from './protocol.js';
import { createMultiTabRuntime } from './runtime.js';
import { createChannelBus, makeFakeLockManager, readyAtBoot, waitFor } from './testing.js';

describe('createMultiTabRuntime promotion with a sync in flight', () => {
  it('fails the sync the old leader took but never acked once this tab is promoted', async () => {
    const bus = createChannelBus();
    const locks = makeFakeLockManager();
    const leaderHandled: StoreRequest[] = [];
    // Tab A's core takes requests and never acks: its tab goes away before the ack is sent.
    const silentCore = readyAtBoot(() => ({
      handle: async (req) => {
        leaderHandled.push(req);
      },
      dispose: async () => {},
    }));
    const aEvents: StoreEvent[] = [];
    const a = createMultiTabRuntime({
      channel: bus.open(),
      clientId: 'tab-a',
      createCore: silentCore,
      dataDir: 'memory://ws',
      emitToTab: (e) => aEvents.push(e),
      locks,
    });
    const bEvents: StoreEvent[] = [];
    const b = createMultiTabRuntime({
      channel: bus.open(),
      clientId: 'tab-b',
      createCore: () => ({ handle: async () => {}, dispose: async () => {} }),
      dataDir: 'memory://ws',
      emitToTab: (e) => bEvents.push(e),
      locks,
    });
    for (const tab of [a, b]) {
      tab.handleTabRequest({
        kind: 'boot',
        dataDir: 'memory://ws',
        userId: 'user-1',
        workspaceId: asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b'),
      });
    }
    await waitFor(() => aEvents.some((e) => e.kind === 'role' && e.isLeader));
    expect(aEvents.filter((e) => e.kind === 'role').at(-1)).toEqual({
      isLeader: true,
      kind: 'role',
    });

    b.handleTabRequest({ changes: [], kind: 'sync', requestId: 'sync-1', table: 'tasks' });
    await waitFor(() => leaderHandled.some((r) => r.kind === 'sync'));
    expect(leaderHandled.filter((r) => r.kind === 'sync')).toHaveLength(1);

    await a.dispose(); // releases the lock, so tab B is promoted
    await waitFor(() => bEvents.some((e) => e.kind === 'synced'));

    expect(bEvents.filter((e) => e.kind === 'role').at(-1)).toEqual({
      isLeader: true,
      kind: 'role',
    });
    expect(bEvents.filter((e) => e.kind === 'synced')).toEqual([
      { error: expect.stringContaining('leader'), kind: 'synced', requestId: 'sync-1' },
    ]);
    await b.dispose();
  });
});

// An emit the old leader never handled before going away must reach the promoted leader, and a
// replayed subscription must carry its window beside the params, not merged into them.
describe('createMultiTabRuntime promotion while the old leader went silent', () => {
  /** A lock manager whose second waiter on a name is granted only when the test says the holder
   *  died. Per name, so a follower's own liveness lock is granted at once. */
  function manualLocks(): LockManagerLike & { holderDied(): void } {
    let waiter: (() => Promise<void>) | null = null;
    const held = new Set<string>();
    return {
      request(name, _options, callback) {
        if (!held.has(name)) {
          held.add(name);
          return callback();
        }
        waiter = callback;
        return new Promise(() => {});
      },
      query: async () => ({ held: [...held].map((name) => ({ name })) }),
      holderDied() {
        void waiter?.();
      },
    };
  }

  /** Records every request; rejects each of kind `rejects`, as a core whose write fails does. */
  const recordingCore =
    (handled: StoreRequest[], rejects?: StoreRequest['kind']) =>
    (emit: (event: StoreEvent) => void): StoreCore => ({
      async handle(req) {
        handled.push(req);
        if (req.kind === rejects) throw new Error('QuotaExceededError: IndexedDB write failed');
        if (req.kind === 'boot')
          emit({ kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false });
      },
      async dispose() {},
    });

  const BOOT: StoreRequest = {
    kind: 'boot',
    dataDir: 'idb://notes',
    userId: 'user-1',
    workspaceId: asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b'),
  };

  /** Tab A leads, tab B follows; `kill` silences A's channel and hands the lock to B. A's core
   *  rejects every request of kind `rejectsInA`. */
  async function twoTabs(rejectsInA?: StoreRequest['kind']) {
    const bus = createChannelBus();
    const locks = manualLocks();
    const handledA: StoreRequest[] = [];
    const handledB: StoreRequest[] = [];
    const eventsB: StoreEvent[] = [];
    const channelA = bus.open();
    // A script of the origin that listens on the channel.
    const overheard: unknown[] = [];
    bus.open().onmessage = ({ data }) => overheard.push(data);
    createMultiTabRuntime({
      channel: channelA,
      dataDir: 'idb://notes',
      locks,
      emitToTab: () => {},
      createCore: recordingCore(handledA, rejectsInA),
    }).handleTabRequest(BOOT);
    const tabB = createMultiTabRuntime({
      channel: bus.open(),
      dataDir: 'idb://notes',
      locks,
      emitToTab: (e) => eventsB.push(e),
      createCore: recordingCore(handledB),
    });
    tabB.handleTabRequest(BOOT);
    await waitFor(() => false, 5);
    return {
      eventsB,
      handledA,
      handledB,
      overheard,
      tabB,
      kill() {
        // The browser kills tab A: its channel goes silent before its lock is freed.
        channelA.close();
      },
      promote: () => locks.holderDied(),
    };
  }

  it('hands an emit the dead leader never handled to the promoted core, exactly once', async () => {
    const emit: StoreRequest = {
      kind: 'emit',
      spec: {
        id: 'c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91',
        entityTable: 'notes',
        entityId: '5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c',
        change: { title: 'typed in tab B' },
        expectedRevision: 3,
        auditLabel: 'note.title.update',
        ts: 1,
      },
    };
    const tabs = await twoTabs();
    tabs.kill();
    tabs.tabB.handleTabRequest(emit); // relayed to the dead leader
    tabs.promote();
    await waitFor(() => tabs.handledB.some((r) => r.kind === 'emit'));
    await waitFor(() => false, 5);

    expect(tabs.handledB.map((r) => r.kind)).toContain('boot');
    expect(tabs.handledA.filter((r) => r.kind === 'emit')).toHaveLength(0);
    expect(tabs.handledB.filter((r) => r.kind === 'emit')).toEqual([emit]);
  });

  it("a follower emit the leader's core rejected is reported to its tab and not replayed to the next leader", async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const emit = (id: string): StoreRequest => ({
      kind: 'emit',
      spec: {
        id,
        entityTable: 'notes',
        entityId: '5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c',
        change: { title: 'typed in tab B' },
        expectedRevision: 3,
        auditLabel: 'note.title.update',
        ts: 1,
      },
    });
    const tabs = await twoTabs('emit');
    tabs.tabB.handleTabRequest(emit('rejected-1'));
    await waitFor(() => tabs.eventsB.some((e) => e.kind === 'error'));
    tabs.kill();
    tabs.tabB.handleTabRequest(emit('unsent-2')); // relayed to the dead leader
    tabs.promote();
    await waitFor(() => tabs.handledB.some((r) => r.kind === 'emit'));
    await waitFor(() => false, 5);

    expect(tabs.handledA.filter((r) => r.kind === 'emit')).toEqual([emit('rejected-1')]);
    expect(tabs.eventsB.filter((e) => e.kind === 'error')).toEqual([
      {
        kind: 'error',
        message: '[store] the store core failed to handle a request',
        context: { failure: 'request', request: 'emit', intentId: 'rejected-1' },
      },
    ]);
    expect(tabs.handledB.filter((r) => r.kind === 'emit')).toEqual([emit('unsent-2')]);
    errors.mockRestore();
  });

  const auth = (token: string, userId = 'user-1'): Extract<StoreRequest, { kind: 'setAuth' }> => ({
    apiBaseUrl: '/api',
    kind: 'setAuth',
    token,
    userId,
    workspaceId: '7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b',
  });

  it('gives the promoted core the last credentials of its own page, then sends what waits', async () => {
    const tabs = await twoTabs();
    tabs.tabB.handleTabRequest({ ...auth('first'), requestId: 'req-1' });
    tabs.tabB.handleTabRequest({ ...auth('secret-token'), requestId: 'req-2' });
    tabs.tabB.handleTabRequest({ ...auth('of another user', 'user-2'), requestId: 'req-3' });
    expect(tabs.eventsB.slice(-3)).toEqual([
      { kind: 'answered', requestId: 'req-1' },
      { kind: 'answered', requestId: 'req-2' },
      expect.objectContaining({ context: { failure: 'store-owner' }, requestId: 'req-3' }),
    ]);
    tabs.kill();
    tabs.tabB.handleTabRequest({ intentId: 'i1', kind: 'resolveConflict' });
    tabs.promote();
    await waitFor(() => tabs.handledB.some((r) => r.kind === 'flush'));

    expect(tabs.handledB).toEqual([
      BOOT,
      auth('secret-token'),
      { intentId: 'i1', kind: 'resolveConflict' },
      { kind: 'flush' },
    ]);
    expect(JSON.stringify(tabs.overheard)).toContain('resolveConflict');
    expect(JSON.stringify(tabs.overheard)).not.toContain('secret-token');
    expect(tabs.handledA.map((r) => r.kind)).toEqual(['boot']);
  });

  it('keeps no credentials of another workspace for the promoted core', async () => {
    const tabs = await twoTabs();
    const own = auth('own');
    const respelled = { ...own, workspaceId: own.workspaceId.replaceAll('-', '').toUpperCase() };
    tabs.tabB.handleTabRequest({ ...respelled, requestId: 'req-1' });
    tabs.tabB.handleTabRequest({
      ...auth('of another workspace'),
      requestId: 'req-2',
      workspaceId: '22222222-2222-4222-8222-222222222222',
    });
    expect(tabs.eventsB.slice(-2)).toEqual([
      { kind: 'answered', requestId: 'req-1' },
      expect.objectContaining({ context: { failure: 'store-workspace' }, requestId: 'req-2' }),
    ]);
    tabs.kill();
    tabs.promote();
    await waitFor(() => tabs.handledB.some((r) => r.kind === 'setAuth'));
    await waitFor(() => false, 5);
    expect(tabs.handledB.filter((r) => r.kind === 'setAuth')).toEqual([respelled]);
  });

  it('gives the promoted core no credentials when its page set none, or is signing out', async () => {
    const silent = await twoTabs();
    silent.kill();
    silent.promote();
    await waitFor(() => silent.handledB.length > 0);
    await waitFor(() => false, 5);
    expect(silent.handledB).toEqual([BOOT]);

    const leaving = await twoTabs();
    leaving.kill();
    leaving.tabB.handleTabRequest(auth('secret-token'));
    leaving.tabB.handleTabRequest({ kind: 'wipe' });
    leaving.promote();
    await waitFor(() => leaving.handledB.length > 1);
    await waitFor(() => false, 5);
    expect(leaving.handledB.map((r) => r.kind).slice(0, 2)).toEqual(['boot', 'wipe']);
  });

  it('replays a subscription with the params it was made with, then its window', async () => {
    const tabs = await twoTabs();
    tabs.tabB.handleTabRequest({
      kind: 'subscribe',
      subscriptionId: 'sub-1',
      projection: 'notes-by-tag',
      params: ['urgent', 'q4'],
    });
    tabs.tabB.handleTabRequest({ kind: 'setWindow', subscriptionId: 'sub-1', start: 50, end: 100 });
    tabs.kill();
    tabs.promote();
    await waitFor(() => tabs.handledB.some((r) => r.kind === 'setWindow'));

    const replayed = tabs.handledB.filter((r) => r.kind === 'subscribe' || r.kind === 'setWindow');
    expect(replayed).toEqual([
      expect.objectContaining({ kind: 'subscribe', params: ['urgent', 'q4'] }),
      expect.objectContaining({ kind: 'setWindow', start: 50, end: 100 }),
    ]);
  });
});
