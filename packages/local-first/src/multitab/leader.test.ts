// The leader returns a `synced` ack to the tab that sent the sync, under that tab's own id, by the
// namespaced requestId, not by whichever tab's request happens to be in flight when the core acks. The
// StoreCore contract does not promise an ack inside the request's own turn (a core may ack a group
// of batches once they commit), so in-flight routing would hand a follower's ack to another tab and
// leave the follower's applyChanges waiting.
import { asWorkspaceId } from '@statebloom/core';
import { describe, expect, it, vi } from 'vitest';
import type { StoreCore, StoreEvent, StoreRequest } from '../protocol.js';
import { createLeader } from './leader.js';
import { splitSub, type ChannelLike, type ChannelMessage } from './protocol.js';
import { bootTabs, readyAtBoot, waitFor } from './testing.js';

// A fast scroll sends a `setWindow` per row boundary. Only the latest window of a subscription is
// worth a windowed query, so a queued one that has not started is replaced, in its place; the other
// requests keep the order they arrived in.
describe('createLeader window requests', () => {
  function parkedLeader() {
    const handled: StoreRequest[] = [];
    const { promise: parked, resolve: release } = Promise.withResolvers<void>();
    const createCore = (): StoreCore => ({
      handle: async (req) => {
        handled.push(req);
        // The first request holds the queue, so everything after it waits, not started.
        if (handled.length === 1) await parked;
      },
      dispose: async () => {},
    });
    const leader = createLeader({
      channel: { close() {}, onmessage: null, postMessage: () => {} },
      clientId: 'tab-a',
      createCore: readyAtBoot(createCore),
      emitToTab: () => {},
    });
    return { handled, leader, release };
  }
  const windowRequest = (subscriptionId: string, start: number): StoreRequest => ({
    kind: 'setWindow',
    subscriptionId,
    start,
    end: start + 50,
  });
  const describeRequest = (req: StoreRequest): string => {
    if (req.kind === 'setWindow') {
      const sub = splitSub(req.subscriptionId);
      return `setWindow:${sub?.clientId}:${sub?.localId}:${req.start}`;
    }
    return req.kind === 'sync' ? `sync:${req.table}` : req.kind;
  };

  it('a burst of setWindow for one subscription leaves only the latest queued, and other requests keep their order', async () => {
    const { handled, leader, release } = parkedLeader();
    await bootTabs(leader, ['tab-b']);
    leader.handleTabRequest({ kind: 'flush' });
    await waitFor(() => handled.length === 1);

    leader.handleTabRequest(windowRequest('sub-1', 0));
    leader.handleTabRequest({ changes: [], kind: 'sync', table: 'first' });
    leader.handleTabRequest(windowRequest('sub-1', 10));
    leader.handleTabRequest(windowRequest('sub-2', 0));
    leader.handleTabRequest({ changes: [], kind: 'sync', table: 'second' });
    leader.handleTabRequest(windowRequest('sub-1', 20));
    leader.onChannelMessage({ clientId: 'tab-b', req: windowRequest('sub-1', 5), type: 'req' });
    leader.onChannelMessage({ clientId: 'tab-b', req: windowRequest('sub-1', 15), type: 'req' });
    release();
    await waitFor(() => handled.length === 6);
    await Promise.resolve();

    expect(handled.map(describeRequest)).toEqual([
      'flush',
      'setWindow:tab-a:sub-1:20',
      'sync:first',
      'setWindow:tab-a:sub-2:0',
      'sync:second',
      'setWindow:tab-b:sub-1:15',
    ]);
  });

  it('a window is not moved across an unsubscribe or subscribe of its subscription', async () => {
    const { handled, leader, release } = parkedLeader();
    leader.handleTabRequest({ kind: 'flush' });
    await waitFor(() => handled.length === 1);

    leader.handleTabRequest(windowRequest('sub-1', 0));
    leader.handleTabRequest({ kind: 'unsubscribe', subscriptionId: 'sub-1' });
    leader.handleTabRequest({
      kind: 'subscribe',
      subscriptionId: 'sub-1',
      projection: 'notes',
      params: {},
    });
    leader.handleTabRequest(windowRequest('sub-1', 10));
    leader.handleTabRequest(windowRequest('sub-1', 20));
    release();
    await waitFor(() => handled.length === 5);

    expect(handled.map(describeRequest)).toEqual([
      'flush',
      'setWindow:tab-a:sub-1:0',
      'unsubscribe',
      'subscribe',
      'setWindow:tab-a:sub-1:20',
    ]);
  });

  it('a setWindow that arrives while the previous one runs is queued, not dropped', async () => {
    const { handled, leader, release } = parkedLeader();
    leader.handleTabRequest(windowRequest('sub-1', 0));
    await waitFor(() => handled.length === 1);
    leader.handleTabRequest(windowRequest('sub-1', 10));
    release();
    await waitFor(() => handled.length === 2);

    expect(handled.map(describeRequest)).toEqual([
      'setWindow:tab-a:sub-1:0',
      'setWindow:tab-a:sub-1:10',
    ]);
  });
});

describe('createLeader sync acknowledgement routing', () => {
  it('routes each ack to the tab that sent the sync, with its local id, even when acked late', async () => {
    let coreEmit: (event: StoreEvent) => void = () => {};
    const handled: StoreRequest[] = [];
    // A core that records requests and acks nothing on its own: the test acks after both turns.
    const createCore = (emit: (event: StoreEvent) => void): StoreCore => {
      coreEmit = emit;
      return {
        handle: async (req) => {
          handled.push(req);
        },
        dispose: async () => {},
      };
    };
    const posted: ChannelMessage[] = [];
    const channel: ChannelLike = {
      close() {},
      onmessage: null,
      postMessage: (m) => posted.push(m),
    };
    const ownTab: StoreEvent[] = [];
    const leader = createLeader({
      channel,
      clientId: 'tab-a',
      createCore: readyAtBoot(createCore),
      emitToTab: (e) => ownTab.push(e),
    });

    await bootTabs(leader, ['tab-b']);
    posted.length = 0;
    ownTab.length = 0;

    // Two tabs, the same client-local id: tab B's (a follower) first, then the leader's own.
    const req: StoreRequest = { changes: [], kind: 'sync', requestId: 'sync-1', table: 'tasks' };
    leader.onChannelMessage({ clientId: 'tab-b', req, type: 'req' });
    leader.handleTabRequest(req);
    await waitFor(() => handled.length === 2);
    expect(handled.map((r) => r.kind)).toEqual(['sync', 'sync']);

    // Both acks are emitted only now, while the leader's own request is the last one handled.
    for (const req of handled) {
      if (req.kind === 'sync' && req.requestId !== undefined) {
        coreEmit({ kind: 'synced', requestId: req.requestId });
      }
    }

    expect(posted.filter((m) => m.type === 'event')).toEqual([
      { clientId: 'tab-b', event: { kind: 'synced', requestId: 'sync-1' }, type: 'event' },
    ]);
    expect(ownTab).toEqual([{ kind: 'synced', requestId: 'sync-1' }]);
  });
});

// A `syncState` event follows a change in the coordinator, not a request, so it is routed by its
// subscription id like a delta; a tab that leaves has its sync-state subscriptions ended in the core.
describe('createLeader sync-state subscriptions', () => {
  it('routes each state to the tab that subscribed, and ends the subscriptions of a tab that leaves', async () => {
    let coreEmit: (event: StoreEvent) => void = () => {};
    const handled: StoreRequest[] = [];
    const createCore = (emit: (event: StoreEvent) => void): StoreCore => {
      coreEmit = emit;
      return {
        handle: async (req) => {
          handled.push(req);
        },
        dispose: async () => {},
      };
    };
    const posted: ChannelMessage[] = [];
    const ownTab: StoreEvent[] = [];
    const leader = createLeader({
      channel: { close() {}, onmessage: null, postMessage: (m) => posted.push(m) },
      clientId: 'tab-a',
      createCore: readyAtBoot(createCore),
      emitToTab: (e) => ownTab.push(e),
    });
    await bootTabs(leader, ['tab-b']);
    posted.length = 0;
    ownTab.length = 0;
    const subscribe: StoreRequest = { kind: 'subscribeSyncState', subscriptionId: 'sub-1' };
    leader.onChannelMessage({ clientId: 'tab-b', req: subscribe, type: 'req' });
    leader.handleTabRequest(subscribe);
    await waitFor(() => handled.length === 2);

    // Emitted after both requests were handled, while the leader's own is the last one in flight.
    const state = { pending: 1, rejects: [], retrying: [] };
    for (const req of handled) {
      if (req.kind === 'subscribeSyncState') {
        coreEmit({ kind: 'syncState', state, subscriptionId: req.subscriptionId });
      }
    }

    const toTab = { kind: 'syncState', state, subscriptionId: 'sub-1' };
    expect(posted.filter((m) => m.type === 'event')).toEqual([
      { clientId: 'tab-b', event: toTab, type: 'event' },
    ]);
    expect(ownTab).toEqual([toTab]);

    leader.onChannelMessage({ clientId: 'tab-b', type: 'gone' });
    await waitFor(() => handled.length === 3);
    expect(handled[2]).toEqual({ kind: 'unsubscribeSyncState', subscriptionId: 'tab-b sub-1' });
  });
});

describe('createLeader emit acknowledgement', () => {
  it('acks a follower emit only once its core has handled it, and never its own', async () => {
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    const handled: StoreRequest[] = [];
    const createCore = (): StoreCore => ({
      handle: async (req) => {
        handled.push(req);
        await gate;
      },
      dispose: async () => {},
    });
    const posted: ChannelMessage[] = [];
    const channel: ChannelLike = {
      close() {},
      onmessage: null,
      postMessage: (m) => posted.push(m),
    };
    const leader = createLeader({
      channel,
      clientId: 'tab-a',
      createCore: readyAtBoot(createCore),
      emitToTab: () => {},
    });
    await bootTabs(leader, ['tab-b']);
    const emit = (id: string): StoreRequest => ({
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

    leader.onChannelMessage({ clientId: 'tab-b', req: emit('from-b'), type: 'req' });
    leader.handleTabRequest(emit('from-a'));
    await waitFor(() => handled.length === 1);
    expect(posted.filter((m) => m.type === 'emitted')).toEqual([]); // still being handled

    release();
    await waitFor(() => handled.length === 2);
    await waitFor(() => false, 3);
    expect(posted.filter((m) => m.type === 'emitted')).toEqual([
      { clientId: 'tab-b', intentId: 'from-b', type: 'emitted' },
    ]);
  });
});

// A core's `handle` may reject (an emit whose write cannot be persisted, for one). The leader runs
// every tab's requests through one queue, so a rejection must not keep a later request, or the
// final `dispose`, from the core.
describe('createLeader with a core that rejects a request', () => {
  const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
  const emitOf = (id: string): StoreRequest => ({
    kind: 'emit',
    spec: {
      id,
      entityTable: 'notes',
      entityId: 'note-1',
      change: { title: 'quota exceeded' },
      expectedRevision: 1,
      auditLabel: 'note.title.update',
      ts: 1,
    },
  });
  const EMIT = emitOf('i1');
  const FLUSH: StoreRequest = { kind: 'flush' };

  /** A leader whose core rejects the first request it is given and handles every later one. */
  async function leaderRejectingFirst() {
    const handled: StoreRequest[] = [];
    const createCore = (emit: (event: StoreEvent) => void): StoreCore => ({
      handle: async (req) => {
        handled.push(req);
        if (handled.length === 1) throw new Error('QuotaExceededError: "secret title"');
        if (req.kind === 'dispose') emit({ kind: 'closed' });
      },
      dispose: async () => {},
    });
    const posted: ChannelMessage[] = [];
    const ownTab: StoreEvent[] = [];
    const leader = createLeader({
      channel: { close() {}, onmessage: null, postMessage: (m) => posted.push(m) },
      clientId: 'tab-a',
      createCore: readyAtBoot(createCore),
      emitToTab: (e) => ownTab.push(e),
    });
    await bootTabs(leader, ['tab-b']);
    posted.length = 0;
    ownTab.length = 0;
    const eventsFor = (clientId: string): StoreEvent[] =>
      clientId === 'tab-a'
        ? ownTab
        : posted.flatMap((m) => (m.type === 'event' && m.clientId === clientId ? [m.event] : []));
    const send = (from: string, req: StoreRequest): void => {
      if (from === 'tab-a') leader.handleTabRequest(req);
      else leader.onChannelMessage({ clientId: from, req, type: 'req' });
    };
    return { eventsFor, handled, leader, posted, send };
  }

  const rejected: [string, StoreRequest][] = [
    ['emit', EMIT],
    ['flush', FLUSH],
    ['sync', { changes: [], kind: 'sync', requestId: 'sync-1', table: 'notes' }],
    ['subscribe', { kind: 'subscribe', params: {}, projection: 'notes', subscriptionId: 'sub-1' }],
    ['evict', { kind: 'evict', reason: 'revoked', scope: { workspaceId: WS } }],
  ];
  const cases = rejected.flatMap(([kind, req]) =>
    ['tab-a', 'tab-b'].map((from) => ({ from, kind, req }))
  );

  it.each(cases)(
    'a rejected $kind from $from is reported to that tab, and the next requests and dispose still run',
    async ({ from, kind, req }) => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { eventsFor, handled, leader, posted, send } = await leaderRejectingFirst();
      const other = from === 'tab-a' ? 'tab-b' : 'tab-a';

      send(from, req);
      send(from, FLUSH);
      send(other, FLUSH);
      await waitFor(() => handled.length === 3);
      await leader.dispose();

      expect(handled.map((r) => r.kind)).toEqual([kind, 'flush', 'flush', 'dispose']);
      const failure =
        kind === 'emit'
          ? { failure: 'request', request: 'emit', intentId: 'i1' }
          : kind === 'subscribe'
            ? { failure: 'request', request: 'subscribe', subscriptionId: 'sub-1' }
            : { failure: 'request', request: kind };
      const told: StoreEvent[] = [
        {
          kind: 'error',
          message: '[store] the store core failed to handle a request',
          context: failure,
          ...(kind === 'sync' ? { requestId: 'sync-1' } : {}),
        },
      ];
      if (kind === 'sync')
        told.push({ kind: 'synced', requestId: 'sync-1', error: expect.any(String) });
      expect(eventsFor(from)).toEqual(from === 'tab-a' ? [...told, { kind: 'closed' }] : told);
      expect(eventsFor(other)).toEqual(other === 'tab-a' ? [{ kind: 'closed' }] : []);
      // The thrown text stays out of every event and message.
      expect(JSON.stringify(posted)).not.toContain('secret title');
      expect(posted.filter((m) => m.type === 'emitted')).toEqual([]);
      errors.mockRestore();
    }
  );

  it('acks a follower emit the core handled after an earlier one it rejected', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { handled, posted, send } = await leaderRejectingFirst();

    send('tab-b', EMIT);
    send('tab-b', emitOf('i2'));
    await waitFor(() => handled.length === 2);
    await waitFor(() => false, 3);

    expect(posted.filter((m) => m.type === 'emitted')).toEqual([
      { clientId: 'tab-b', intentId: 'i2', type: 'emitted' },
    ]);
    errors.mockRestore();
  });

  it('a rejected wipe from a follower still closes every tab, disposes the core and ends', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onEnd = vi.fn();
    const handled: StoreRequest[] = [];
    const posted: ChannelMessage[] = [];
    const ownTab: StoreEvent[] = [];
    const leader = createLeader({
      channel: { close() {}, onmessage: null, postMessage: (m) => posted.push(m) },
      clientId: 'tab-a',
      createCore: readyAtBoot((emit) => ({
        handle: async (req) => {
          handled.push(req);
          if (req.kind === 'wipe') throw new Error('disk I/O error');
          if (req.kind === 'dispose') emit({ kind: 'closed' });
        },
        dispose: async () => {},
      })),
      emitToTab: (e) => ownTab.push(e),
      onEnd,
    });
    await bootTabs(leader, ['tab-b']);
    posted.length = 0;
    ownTab.length = 0;

    leader.onChannelMessage({ clientId: 'tab-b', req: { kind: 'wipe' }, type: 'req' });
    await waitFor(() => onEnd.mock.calls.length === 1);

    expect(handled.map((r) => r.kind)).toEqual(['wipe', 'dispose']);
    expect(posted.filter((m) => m.type !== 'leader-announce')).toEqual([
      {
        clientId: 'tab-b',
        event: {
          kind: 'error',
          message: '[store] the store core failed to wipe the store',
          context: { failure: 'wipe', request: 'wipe' },
        },
        type: 'event',
      },
      { clientId: 'tab-b', event: { kind: 'closed' }, type: 'event' },
      {
        clientId: 'tab-b',
        failure: '[store] the store core failed to wipe the store',
        removesDataDir: true,
        type: 'wiped',
      },
    ]);
    expect(ownTab).toEqual([
      expect.objectContaining({ context: { failure: 'store-wiped' } }),
      { kind: 'closed' },
    ]);
    errors.mockRestore();
  });
});
