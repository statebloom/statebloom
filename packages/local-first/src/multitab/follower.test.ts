import { asWorkspaceId } from '@statebloom/core';
import { describe, expect, it } from 'vitest';
import type { StoreEvent, StoreRequest } from '../protocol.js';
import { createFollower, reduceShadow, type ShadowedSubscription } from './follower.js';
import type { ChannelLike, ChannelMessage } from './protocol.js';

// A store serves exactly one workspace, so a boot must name the same workspace this file's fixture
// rows belong to; otherwise `evict` would correctly no-op and the test would check nothing.
const BOOT_WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');

type Subscribe = Extract<StoreRequest, { kind: 'subscribe' }>;
type SetWindow = Extract<StoreRequest, { kind: 'setWindow' }>;

const SUB = (
  id: string,
  params: unknown = { workspaceId: 'ws', start: 0, limit: 50 }
): Subscribe => ({
  kind: 'subscribe',
  subscriptionId: id,
  projection: 'task-window',
  params,
});
const WINDOW = (id: string, start: number, end: number): SetWindow => ({
  kind: 'setWindow',
  subscriptionId: id,
  start,
  end,
});
const UNSUB = (id: string): StoreRequest => ({ kind: 'unsubscribe', subscriptionId: id });
const SHADOWED = (id: string): ReadonlyMap<string, ShadowedSubscription> =>
  new Map([[id, { subscribe: SUB(id) }]]);

describe('reduceShadow', () => {
  it('setWindow before any subscribe exists for that id leaves the shadow unchanged', () => {
    const shadow = new Map<string, ShadowedSubscription>();
    const next = reduceShadow(shadow, WINDOW('sub-1', 0, 50));
    expect(next.has('sub-1')).toBe(false);
    expect([...next.entries()]).toEqual([...shadow.entries()]);
  });

  // Merging the window into `params` (as `start`/`limit`) would turn an array into an object with
  // index keys and overwrite an object's own `start`/`limit`.
  it('setWindow keeps the subscribe as sent and holds the window beside it', () => {
    const tagged = SUB('sub-1', ['urgent', 'q4']);
    const keyed = SUB('sub-2', { start: 'monday', limit: 'week' });
    let shadow = reduceShadow(reduceShadow(new Map(), tagged), keyed);
    shadow = reduceShadow(shadow, WINDOW('sub-1', 50, 100));
    shadow = reduceShadow(shadow, WINDOW('sub-2', 0, 20));
    expect(shadow.get('sub-1')).toEqual({ subscribe: tagged, window: WINDOW('sub-1', 50, 100) });
    expect(shadow.get('sub-1')?.subscribe.params).toEqual(['urgent', 'q4']);
    expect(shadow.get('sub-2')?.subscribe.params).toEqual({ start: 'monday', limit: 'week' });
  });

  it('repeated setWindow on the same subscription: last one wins', () => {
    let shadow = SHADOWED('sub-1');
    shadow = reduceShadow(shadow, WINDOW('sub-1', 0, 20));
    shadow = reduceShadow(shadow, WINDOW('sub-1', 100, 150));
    expect(shadow.get('sub-1')?.window).toEqual(WINDOW('sub-1', 100, 150));
  });

  it('a re-subscribe drops the window of the subscription it replaces', () => {
    let shadow = reduceShadow(SHADOWED('sub-1'), WINDOW('sub-1', 0, 20));
    shadow = reduceShadow(shadow, SUB('sub-1', { workspaceId: 'ws2' }));
    expect(shadow.get('sub-1')).toEqual({ subscribe: SUB('sub-1', { workspaceId: 'ws2' }) });
  });

  it('unsubscribe then setWindow on the same id leaves no entry for that id', () => {
    let shadow = SHADOWED('sub-1');
    shadow = reduceShadow(shadow, UNSUB('sub-1'));
    shadow = reduceShadow(shadow, WINDOW('sub-1', 0, 20));
    expect(shadow.has('sub-1')).toBe(false);
  });

  it('a non-shadowed message kind leaves the map reference and contents untouched', () => {
    const shadow = SHADOWED('sub-1');
    const boot: StoreRequest = {
      kind: 'boot',
      dataDir: 'opfs-ahp://ws',
      userId: 'user-1',
      workspaceId: BOOT_WS,
    };
    const dispose: StoreRequest = { kind: 'dispose' };
    const setAuth: StoreRequest = {
      kind: 'setAuth',
      apiBaseUrl: 'https://example.test',
      token: null,
      userId: 'user',
      workspaceId: 'ws',
    };
    for (const req of [boot, dispose, setAuth]) {
      expect(reduceShadow(shadow, req)).toBe(shadow); // identity: same reference, untouched
    }
  });
});

describe('createFollower sync acknowledgement across a leader change', () => {
  it('fails a sync the replaced leader never acked, and only that one', () => {
    const posted: ChannelMessage[] = [];
    const channel: ChannelLike = {
      close() {},
      onmessage: null,
      postMessage: (m) => posted.push(m),
    };
    const tab: StoreEvent[] = [];
    const follower = createFollower({ channel, clientId: 'tab-b', emitToTab: (e) => tab.push(e) });
    follower.onChannelMessage({ epoch: 1, type: 'leader-announce' });

    follower.handleTabRequest({ changes: [], kind: 'sync', requestId: 'sync-1', table: 'tasks' });
    follower.handleTabRequest({ changes: [], kind: 'sync', requestId: 'sync-2', table: 'tasks' });
    // The leader acks sync-2 and re-announces itself (a late tab joined): nothing is lost yet.
    follower.onChannelMessage({
      clientId: 'tab-b',
      event: { kind: 'synced', requestId: 'sync-2' },
      type: 'event',
    });
    follower.onChannelMessage({ epoch: 1, type: 'leader-announce' });
    expect(tab).toEqual([{ kind: 'synced', requestId: 'sync-2' }]);

    // A different leader takes over: sync-1 went to the old one, whose ack can no longer arrive.
    follower.onChannelMessage({ epoch: 2, type: 'leader-announce' });
    expect(tab).toEqual([
      { kind: 'synced', requestId: 'sync-2' },
      { error: expect.stringContaining('leader'), kind: 'synced', requestId: 'sync-1' },
    ]);
    // It is not re-sent to the new leader: whether the old one applied it is unknown.
    const forwardedSyncs = posted.filter((m) => m.type === 'req' && m.req.kind === 'sync');
    expect(forwardedSyncs).toHaveLength(2);
  });
});

describe('createFollower emits across a leader change', () => {
  const EMIT = (id: string): StoreRequest => ({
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

  it('re-sends to a new leader only the emits the old one never acked', () => {
    const posted: ChannelMessage[] = [];
    const channel: ChannelLike = {
      close() {},
      onmessage: null,
      postMessage: (m) => posted.push(m),
    };
    const follower = createFollower({ channel, clientId: 'tab-b', emitToTab: () => {} });
    follower.onChannelMessage({ epoch: 1, type: 'leader-announce' });

    follower.handleTabRequest(EMIT('i1'));
    follower.handleTabRequest(EMIT('i2'));
    follower.onChannelMessage({ clientId: 'tab-b', intentId: 'i1', type: 'emitted' });
    follower.onChannelMessage({ clientId: 'tab-c', intentId: 'i2', type: 'emitted' }); // not ours
    follower.onChannelMessage({ epoch: 1, type: 'leader-announce' }); // same leader: no replay
    follower.onChannelMessage({ epoch: 2, type: 'leader-announce' });

    const forwarded = posted.flatMap((m) =>
      m.type === 'req' && m.req.kind === 'emit' ? [m.req.spec.id] : []
    );
    expect(forwarded).toEqual(['i1', 'i2', 'i2']);
    expect(follower.heldRequests()).toEqual([EMIT('i2')]);
  });

  describe('whose intent id looks like a relay request id', () => {
    const FLUSH: StoreRequest = { kind: 'flush' };
    function rig() {
      const posted: ChannelMessage[] = [];
      const channel: ChannelLike = {
        close() {},
        onmessage: null,
        postMessage: (m) => posted.push(m),
      };
      const tab: StoreEvent[] = [];
      const follower = createFollower({
        channel,
        clientId: 'tab-b',
        emitToTab: (e) => tab.push(e),
      });
      const announce = (epoch: number) =>
        follower.onChannelMessage({ epoch, type: 'leader-announce' });
      const sent = () => posted.flatMap((m) => (m.type === 'req' ? [m.req] : []));
      const reqIdOf = (req: StoreRequest) =>
        posted.flatMap((m) => (m.type === 'req' && m.req === req ? [m.reqId] : [])).at(-1);
      return { announce, follower, reqIdOf, sent, tab };
    }

    it.each([
      { name: 'emit first', order: [EMIT('req-0'), EMIT('req-1'), FLUSH] },
      { name: 'flush first', order: [FLUSH, EMIT('req-0'), EMIT('req-1')] },
    ])('holds every request until the first leader, in order: $name', ({ order }) => {
      const { announce, follower, sent } = rig();
      for (const req of order) follower.handleTabRequest(req);
      expect(follower.heldRequests()).toEqual(order);
      announce(1);
      expect(sent()).toEqual(order);
      announce(2); // neither was answered: both go to the next leader, once
      expect(sent()).toEqual([...order, ...order]);
    });

    it('lets go of exactly the request an answer names', () => {
      const { announce, follower, reqIdOf, sent, tab } = rig();
      announce(1);
      follower.handleTabRequest(FLUSH);
      const flushId = reqIdOf(FLUSH);
      if (flushId === undefined) throw new Error('the flush was sent without a request id');
      const emit = EMIT(flushId); // the application's own id, equal to the relay's
      follower.handleTabRequest(emit);

      follower.onChannelMessage({ clientId: 'tab-b', reqId: flushId, type: 'handled' });
      expect(follower.heldRequests()).toEqual([emit]);
      follower.handleTabRequest(FLUSH);
      follower.onChannelMessage({ clientId: 'tab-b', intentId: flushId, type: 'emitted' });
      expect(follower.heldRequests()).toEqual([FLUSH]);

      follower.handleTabRequest(emit);
      const rejected: StoreEvent = {
        kind: 'error',
        message: '[store] the store core failed to handle a request',
        context: { failure: 'request', request: 'emit', intentId: flushId },
      };
      follower.onChannelMessage({ clientId: 'tab-b', event: rejected, type: 'event' });
      expect(follower.heldRequests()).toEqual([FLUSH]);
      expect(tab).toEqual([rejected]);
      const before = sent().length;
      announce(2);
      expect(sent().slice(before)).toEqual([FLUSH]);
    });
  });

  it('drops an emit the leader reports rejected, tells its tab and never re-sends it', () => {
    const posted: ChannelMessage[] = [];
    const channel: ChannelLike = {
      close() {},
      onmessage: null,
      postMessage: (m) => posted.push(m),
    };
    const tab: StoreEvent[] = [];
    const follower = createFollower({ channel, clientId: 'tab-b', emitToTab: (e) => tab.push(e) });
    follower.onChannelMessage({ epoch: 1, type: 'leader-announce' });

    follower.handleTabRequest(EMIT('i1'));
    follower.handleTabRequest(EMIT('i2'));
    const rejected: StoreEvent = {
      kind: 'error',
      message: '[store] the store core failed to handle a request',
      context: { failure: 'request', request: 'emit', intentId: 'i1' },
    };
    follower.onChannelMessage({ clientId: 'tab-b', event: rejected, type: 'event' });
    follower.onChannelMessage({ epoch: 2, type: 'leader-announce' });

    expect(tab).toEqual([rejected]);
    const forwarded = posted.flatMap((m) =>
      m.type === 'req' && m.req.kind === 'emit' ? [m.req.spec.id] : []
    );
    expect(forwarded).toEqual(['i1', 'i2', 'i2']);
    expect(follower.heldRequests()).toEqual([EMIT('i2')]);
  });
});
