// `runStoreCore` over its two lanes: what overtakes a sync, what runs alone, which window request the core
// sees, a subscription that ended before it began, and a request the core rejects.
import { asProjectId, asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientSchemaError } from './client-schema-error.js';
import type { StoreEvent, StoreRequest } from './protocol.js';
import { runStoreCore } from './run-store-core.js';
import { waitFor } from './test/wait.js';
import { WasmBlockedError, WasmDownloadError } from './wasm-blocked.js';

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const write = (id: string): StoreRequest => ({
  kind: 'emit',
  requestId: id,
  spec: {
    auditLabel: 'note.edit',
    change: {},
    entityId: 'note-1',
    entityTable: 'notes',
    op: 'update',
    expectedRevision: 1,
    id,
    createdAt: 1,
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
const unsubscribe = (subscriptionId: string): StoreRequest => ({
  kind: 'unsubscribe',
  requestId: `close ${subscriptionId}`,
  subscriptionId,
});
const setWindow = (subscriptionId: string, start: number): StoreRequest => ({
  end: start + 50,
  kind: 'setWindow',
  requestId: `${subscriptionId} at ${start}`,
  start,
  subscriptionId,
});

/** A core that holds each request until the test ends it. */
function setup() {
  const open = new Map<string, PromiseWithResolvers<void>>();
  const started: string[] = [];
  const events: StoreEvent[] = [];
  const handle = runStoreCore(
    () => ({
      dispose: async () => {},
      handle(req) {
        const name = req.requestId ?? req.kind;
        started.push(name);
        const held = Promise.withResolvers<void>();
        open.set(name, held);
        return held.promise;
      },
    }),
    (event) => events.push(event)
  );
  const settle = () => waitFor(() => false, 3); // the lanes wait a task between two batches
  return {
    /** Ends a request the core holds. */
    async end(name: string, error?: Error) {
      const held = open.get(name);
      if (held === undefined) throw new Error(`the core does not hold ${name}`);
      if (error === undefined) held.resolve();
      else held.reject(error);
      await settle();
    },
    events,
    async send(...reqs: StoreRequest[]) {
      for (const req of reqs) handle(req);
      await settle();
    },
    started,
  };
}

describe('a sync under way', () => {
  it('does not hold up a write, which goes ahead of the next sync', async () => {
    const { end, send, started } = setup();
    await send(sync('batch 1'), sync('batch 2'), { kind: 'flush' });
    await send(write('mine'));
    expect(started).toEqual(['batch 1', 'mine']);
    await end('batch 1');
    expect(started).toEqual(['batch 1', 'mine']); // the write goes first
    await end('mine');
    await end('batch 2');
    expect(started).toEqual(['batch 1', 'mine', 'batch 2', 'flush']);
  });

  it.each<StoreRequest>([
    { kind: 'revokeWorkspace', scope: { workspaceId: WS } },
    { kind: 'revokeProject', scope: { projectId: asProjectId('project-1') } },
    { apiBaseUrl: '', kind: 'setAuth', token: null, userId: 'user-a', workspaceId: WS },
    { kind: 'dispose' },
  ])(
    'ends before `$kind`, which runs alone, behind both lanes and ahead of both',
    async (alone) => {
      const { end, send, started } = setup();
      await send(sync('batch'));
      await send(write('before'));
      await send(alone, write('after'), sync('next batch'));
      expect(started).toEqual(['batch', 'before']);
      await end('before');
      expect(started).toHaveLength(2);
      await end('batch');
      expect(started).toEqual(['batch', 'before', alone.kind]);
      await end(alone.kind);
      await end('after');
      expect(started).toEqual(['batch', 'before', alone.kind, 'after', 'next batch']);
    }
  );

  it('keeps an overwrite ahead of the conflict it resolves', async () => {
    const { end, send, started } = setup();
    await send(sync('batch'));
    await send(write('overwrite'), {
      intentId: 'i1',
      kind: 'clearConflict',
      requestId: 'resolve',
    });
    await end('overwrite');
    await end('resolve');
    expect(started).toEqual(['batch', 'overwrite', 'resolve']);
  });

  it('does not hold up the answer to a ping', async () => {
    const { events, send, started } = setup();
    await send(sync('batch'), { kind: 'ping' }, { kind: 'ping' });
    expect(events).toEqual([{ kind: 'pong' }, { kind: 'pong' }]);
    expect(started).toEqual(['batch']);
  });
});

// A fast scroll sends a `setWindow` per row boundary. Only the latest window of a subscription is worth a
// query.
describe('the windows of a subscription', () => {
  it('replace the one still queued, in its place', async () => {
    const { end, send, started } = setup();
    await send(write('first'));
    await send(setWindow('a', 0), setWindow('b', 0), setWindow('a', 10), setWindow('a', 20));
    await end('first');
    await end('a at 20');
    await end('b at 0');
    expect(started).toEqual(['first', 'a at 20', 'b at 0']);
  });

  it('do not move across an unsubscribe or a subscribe of it', async () => {
    const { end, send, started } = setup();
    await send(subscribe('a'));
    await send(
      setWindow('a', 0),
      unsubscribe('a'),
      subscribe('a'),
      setWindow('a', 10),
      setWindow('a', 20)
    );
    for (const name of ['open a', 'a at 0', 'close a', 'open a', 'a at 20']) await end(name);
    expect(started).toEqual(['open a', 'a at 0', 'close a', 'open a', 'a at 20']);
  });

  it('are queued behind the one that runs, not dropped', async () => {
    const { end, send, started } = setup();
    await send(setWindow('a', 0));
    await send(setWindow('a', 10));
    await end('a at 0');
    expect(started).toEqual(['a at 0', 'a at 10']);
  });
});

describe('a subscribe whose unsubscribe arrives before it starts', () => {
  it('never reaches the core, nor does its window, and the unsubscribe is answered', async () => {
    const { end, events, send, started } = setup();
    await send(write('first'));
    await send(subscribe('a'), setWindow('a', 0), subscribe('b'), unsubscribe('a'));
    expect(events).toEqual([{ kind: 'answered', requestId: 'close a' }]);
    await end('first');
    await end('open b');
    expect(started).toEqual(['first', 'open b']);
  });

  it('reaches it once it has started', async () => {
    const { end, send, started } = setup();
    await send(subscribe('a'));
    await send(unsubscribe('a'));
    await end('open a');
    expect(started).toEqual(['open a', 'close a']);
  });
});

describe('a request the core rejects', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());
  const secret = new Error('out of memory at "secret title"');
  const message = '[store] the store core failed to handle a request';

  it.each<[string, StoreRequest, object]>([
    ['emit', write('i1'), { intentId: 'i1' }],
    ['flush', { kind: 'flush', requestId: 'flush' }, {}],
    ['subscribe', subscribe('a'), { subscriptionId: 'a' }],
    [
      'revokeWorkspace',
      { kind: 'revokeWorkspace', requestId: 'revoke', scope: { workspaceId: WS } },
      {},
    ],
  ])('is reported without the thrown text, and the next one runs: %s', async (_, req, more) => {
    const { end, events, send, started } = setup();
    await send(req, sync('next'));
    const requestId = req.requestId ?? '';
    await end(requestId, secret);
    expect(events).toEqual([
      {
        context: { failure: 'request', request: req.kind, ...more },
        kind: 'error',
        message,
        requestId,
      },
    ]);
    expect(started.at(-1)).toBe('next');
  });

  it('fails the ack of a sync too', async () => {
    const { end, events, send } = setup();
    await send(sync('batch'));
    await end('batch', secret);
    expect(events).toEqual([
      {
        context: { failure: 'request', request: 'sync' },
        kind: 'error',
        message,
        requestId: 'batch',
      },
      {
        error: 'the store core failed to apply this batch',
        kind: 'synced',
        requestId: 'batch',
      },
    ]);
  });

  it.each([
    { context: {}, error: new ClientSchemaError('remove intents') },
    { context: {}, error: new WasmBlockedError() },
    { context: { file: 'initdb.wasm' }, error: new WasmDownloadError('initdb.wasm') },
  ])('names what a boot failed with: $error.name', async ({ context, error }) => {
    const { end, events, send } = setup();
    await send({ kind: 'boot', requestId: 'boot', userId: 'user-a', workspaceId: WS });
    await end('boot', error);
    expect(events).toEqual([
      {
        context: { failure: error.failure, ...context },
        kind: 'error',
        message: error.message,
        requestId: 'boot',
      },
    ]);
  });

  it('keeps the text of any other boot error to itself, its `failure` included', async () => {
    const { end, events, send } = setup();
    await send({ kind: 'boot', requestId: 'boot', userId: 'user-a', workspaceId: WS });
    await end('boot', Object.assign(new Error('secret title'), { failure: 'client-schema' }));
    expect(events).toEqual([
      { kind: 'error', message: '[store] the store core failed to boot', requestId: 'boot' },
    ]);
  });
});
