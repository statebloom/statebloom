// The leader over its two lanes: what overtakes a sync, whom two requests in flight answer, and a
// subscription that ended before it began.
import { asProjectId, asWorkspaceId } from '@statebloom/core';
import { describe, expect, it, vi } from 'vitest';
import type { StoreEvent, StoreRequest } from '../protocol.js';
import { createLeader } from './leader.js';
import { splitSub, type ChannelMessage } from './protocol.js';
import { bootTabs, readyAtBoot, waitFor } from './testing.js';

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const write = (id: string): StoreRequest => ({
  kind: 'emit',
  requestId: id,
  spec: {
    auditLabel: 'note.edit',
    change: {},
    entityId: 'note-1',
    entityTable: 'notes',
    expectedRevision: 1,
    id,
    ts: 1,
  },
});
const sync = (requestId: string): StoreRequest => ({
  changes: [],
  kind: 'sync',
  requestId,
  table: 'notes',
});
const subscribe = (subscriptionId: string): StoreRequest => ({
  kind: 'subscribe',
  params: {},
  projection: 'notes',
  requestId: `open ${subscriptionId}`,
  subscriptionId,
});

/** A leader with a follower, whose core holds each request until the test ends it. */
async function setup() {
  const open = new Map<string, PromiseWithResolvers<void>>();
  const started: string[] = [];
  const own: StoreEvent[] = [];
  const posted: ChannelMessage[] = [];
  let tell: (event: StoreEvent) => void = () => {};
  const leader = createLeader({
    channel: { close() {}, onmessage: null, postMessage: (msg) => posted.push(msg) },
    clientId: 'tab-a',
    createCore: readyAtBoot((emit) => {
      tell = emit;
      return {
        dispose: async () => {},
        handle(req) {
          const name = splitSub(req.requestId ?? '')?.localId ?? req.kind;
          started.push(name);
          const held = Promise.withResolvers<void>();
          open.set(name, held);
          return held.promise;
        },
      };
    }),
    emitToTab: (event) => own.push(event),
  });
  await bootTabs(leader, ['tab-b']);
  own.length = 0;
  posted.length = 0;
  return {
    /** Ends a request the core holds. */
    async end(name: string, error?: Error) {
      const held = open.get(name);
      if (error === undefined) held?.resolve();
      else held?.reject(error);
      await waitFor(() => false, 1);
    },
    async fromA(...reqs: StoreRequest[]) {
      for (const req of reqs) leader.handleTabRequest(req);
      await waitFor(() => false, 1);
    },
    async fromB(...reqs: StoreRequest[]) {
      for (const req of reqs) leader.onChannelMessage({ clientId: 'tab-b', req, type: 'req' });
      await waitFor(() => false, 1);
    },
    leader,
    own,
    started,
    tell: (event: StoreEvent) => tell(event),
    told: () =>
      posted.flatMap((m) => (m.type === 'event' && m.clientId === 'tab-b' ? [m.event] : [])),
  };
}

describe('a leader with a sync under way', () => {
  it('hands a write of any tab to the core at once, and the next sync later', async () => {
    const { end, fromA, fromB, started } = await setup();
    await fromA(sync('batch 1'), sync('batch 2'), { kind: 'flush' });
    await fromB(write('from b'));
    expect(started).toEqual(['batch 1', 'from b']);
    await end('batch 1');
    expect(started).toEqual(['batch 1', 'from b']); // the write goes first
    await end('from b');
    await end('batch 2');
    expect(started).toEqual(['batch 1', 'from b', 'batch 2', 'flush']);
  });

  it.each<StoreRequest>([
    { kind: 'evict', reason: 'revoked', scope: { workspaceId: WS } },
    { kind: 'evict-project', scope: { projectId: asProjectId('project-1') } },
    { apiBaseUrl: '', kind: 'setAuth', token: null, userId: 'user-a', workspaceId: WS },
  ])('runs `$kind` alone, behind both lanes and ahead of both', async (alone) => {
    const { end, fromA, fromB, started } = await setup();
    await fromA(sync('batch'));
    await fromB(write('before'));
    await fromA(alone, write('after'), sync('next batch'));
    expect(started).toEqual(['batch', 'before']);
    await end('before');
    expect(started).toHaveLength(2);
    await end('batch');
    expect(started).toEqual(['batch', 'before', alone.kind]);
    await end(alone.kind);
    await end('after');
    expect(started).toEqual(['batch', 'before', alone.kind, 'after', 'next batch']);
  });

  it('disposes of the core once both lanes are empty', async () => {
    const { end, fromA, leader, started } = await setup();
    await fromA(sync('batch'), write('mine'));
    await end('mine');
    const disposed = leader.dispose();
    await waitFor(() => false, 3);
    expect(started).not.toContain('dispose');
    await end('batch');
    await waitFor(() => started.includes('dispose'));
    await end('dispose');
    await disposed;
  });

  it('keeps an overwrite ahead of the conflict it resolves', async () => {
    const { end, fromA, started } = await setup();
    await fromA(sync('batch'), write('overwrite'), {
      intentId: 'i1',
      kind: 'resolveConflict',
      requestId: 'resolve',
    });
    await end('overwrite');
    await end('resolve');
    expect(started.filter((it) => it !== 'batch')).toEqual(['overwrite', 'resolve']);
  });
});

describe('two requests in flight', () => {
  // The same request id in both tabs, and the write starts last.
  const both = async () => {
    const it = await setup();
    await it.fromB(sync('req-1'));
    await it.fromA(write('req-1'));
    expect(it.started).toHaveLength(2);
    return it;
  };

  it('each answer reaches the tab that asked', async () => {
    const { own, tell, told } = await both();
    tell({ kind: 'synced', requestId: 'tab-b req-1' });
    tell({ intentId: 'req-1', kind: 'emitted', requestId: 'tab-a req-1' });
    expect(told()).toEqual([{ kind: 'synced', requestId: 'req-1' }]);
    expect(own).toEqual([{ intentId: 'req-1', kind: 'emitted', requestId: 'req-1' }]);
  });

  it('each rejection reaches the tab that asked, also one without an id', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { end, fromA, fromB, own, started, told } = await setup();
    const { requestId: _none, ...unnamed } = sync('');
    await fromB(unnamed as StoreRequest);
    await fromA(write('mine'));
    expect(started).toEqual(['sync', 'mine']);
    await end('sync', new Error('full'));
    expect(own).toEqual([]);
    expect(told()).toEqual([
      expect.objectContaining({ context: { failure: 'request', request: 'sync' } }),
    ]);
    await end('mine', new Error('full'));
    expect(own).toEqual([
      expect.objectContaining({
        context: { failure: 'request', intentId: 'mine', request: 'emit' },
        requestId: 'mine',
      }),
    ]);
    expect(told()).toHaveLength(1);
    errors.mockRestore();
  });
});

describe('a subscribe whose unsubscribe arrives before it starts', () => {
  it('never reaches the core, nor does its window, and the unsubscribe is answered', async () => {
    const { end, fromA, fromB, own, started, told } = await setup();
    await fromA(write('first'));
    await fromB(
      subscribe('sub-1'),
      { end: 50, kind: 'setWindow', requestId: 'window', start: 0, subscriptionId: 'sub-1' },
      subscribe('sub-2'),
      { kind: 'unsubscribe', requestId: 'close', subscriptionId: 'sub-1' }
    );
    await fromA(subscribe('sub-1')); // another tab's, under the same id
    expect(told()).toEqual([{ kind: 'answered', requestId: 'close' }]);
    await end('first');
    await end('open sub-2');
    expect(started).toEqual(['first', 'open sub-2', 'open sub-1']);
    expect(own).toEqual([]);
  });

  it('reaches it once it has started', async () => {
    const { end, fromA, started } = await setup();
    await fromA(subscribe('sub-1'));
    await fromA(
      { kind: 'unsubscribe', requestId: 'close', subscriptionId: 'sub-1' },
      { ...subscribe('sub-1'), requestId: 'again' },
      { kind: 'unsubscribe', requestId: 'close again', subscriptionId: 'sub-1' }
    );
    await end('open sub-1');
    await end('close');
    expect(started).toEqual(['open sub-1', 'close']);
  });
});
