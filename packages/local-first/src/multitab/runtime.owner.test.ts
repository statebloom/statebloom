// One store belongs to one user, across tabs too. The leader answers a follower's boot only once its
// own boot has gone through, and refuses a tab of another user; a refused tab never leads. A leader
// whose own boot the store refuses steps down so a tab of the store's user can lead. A wipe is never
// skipped and closes every tab. It belongs to one workspace of that user too, and refuses a tab of
// another in the same way. The runtime tests drive a store core over one shared PGlite engine,
// which stands in for one `dataDir` opened by several tabs.
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openEngine, type PgliteEngine } from '../engine.js';
import { bootCoordinator, wipeStore } from '../intent/bindings.js';
import type { WritePathCoordinator } from '../intent/coordinator.js';
import { loadIntents } from '../intent/store.js';
import type { StoreCore, StoreEvent, StoreRequest, TabBootRequest } from '../protocol.js';
import { SchemaDowngradeError } from '../schema-downgrade.js';
import { readSchemaVersion } from '../store-meta.js';
import {
  OWNER_ERROR_EVENT,
  StoreOwnerError,
  StoreWorkspaceError,
  WORKSPACE_ERROR_EVENT,
} from '../store-owner.js';
import { ClientSchemaError } from '../client-schema-error.js';
import { WasmBlockedError, WasmDownloadError } from '../wasm-blocked.js';
import { createFollower } from './follower.js';
import { createLeader } from './leader.js';
import type { ChannelLike, ChannelMessage } from './protocol.js';
import { createMultiTabRuntime, type MultiTabRuntime } from './runtime.js';
import { createStore, EmitError, type WorkerLike } from '../client.js';
import { createChannelBus, makeFakeLockManager, waitFor } from './testing.js';

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const OTHER_WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false };
const bootAs = (
  userId: string,
  more: Partial<TabBootRequest> = {}
): Extract<StoreRequest, { kind: 'boot' }> => ({
  kind: 'boot',
  dataDir: 'memory://notes',
  userId,
  workspaceId: WS,
  ...more,
});
const isOwnerError = (event: StoreEvent): boolean =>
  event.kind === 'error' && event.context?.['failure'] === 'store-owner';

describe('createLeader and the users of its tabs', () => {
  function leader() {
    const handled: StoreRequest[] = [];
    let coreEmit: (event: StoreEvent) => void = () => {};
    const posted: ChannelMessage[] = [];
    const ownTab: StoreEvent[] = [];
    const channel: ChannelLike = {
      close() {},
      onmessage: null,
      postMessage: (m) => posted.push(m),
    };
    const lead = createLeader({
      channel,
      clientId: 'tab-a',
      createCore: (emit) => {
        coreEmit = emit;
        return {
          handle: async (req) => {
            handled.push(req);
          },
          dispose: async () => {},
        };
      },
      emitToTab: (e) => ownTab.push(e),
      epoch: 1,
    });
    const eventsFor = (clientId: string): StoreEvent[] =>
      posted.flatMap((m) => (m.type === 'event' && m.clientId === clientId ? [m.event] : []));
    return { handled, lead, ownTab, eventsFor, ready: () => coreEmit(READY) };
  }

  it('answers a follower boot once its own boot is ready: ready for its user, refused for another', async () => {
    const { handled, lead, eventsFor, ready } = leader();
    lead.onChannelMessage({ clientId: 'tab-b', req: bootAs('user-a'), type: 'req' });
    lead.handleTabRequest(bootAs('user-a'));
    await waitFor(() => handled.length === 1);
    expect(eventsFor('tab-b')).toEqual([]); // the store has not booted for user-a yet

    ready();
    expect(eventsFor('tab-b')).toEqual([expect.objectContaining({ kind: 'ready', warm: true })]);

    lead.onChannelMessage({ clientId: 'tab-c', req: bootAs('user-b'), type: 'req' });
    expect(eventsFor('tab-c')).toEqual([
      {
        kind: 'error',
        message: new StoreOwnerError().message,
        context: { failure: 'store-owner' },
      },
    ]);
  });

  it('refuses a tab of another workspace of its user, and tells one of another user of the owner alone', async () => {
    const { handled, lead, eventsFor, ready } = leader();
    lead.handleTabRequest(bootAs('user-a'));
    await waitFor(() => handled.length === 1);
    ready();
    const elsewhere = { workspaceId: OTHER_WS };
    const boots: Record<string, StoreRequest> = {
      'tab-b': bootAs('user-a', elsewhere),
      // A takeover is for the store of another user: this one holds the user's own writes.
      'tab-c': bootAs('user-a', { ...elsewhere, takeOver: true }),
      'tab-d': bootAs('user-b', elsewhere),
      'tab-e': bootAs('user-a', { workspaceId: asWorkspaceId(WS.toUpperCase()) }),
    };
    for (const [clientId, req] of Object.entries(boots)) {
      lead.onChannelMessage({ clientId, req, type: 'req' });
      lead.onChannelMessage({ clientId, req: { kind: 'wipe', userId: 'user-c' }, type: 'req' });
    }
    await waitFor(() => false, 3);
    expect(eventsFor('tab-b')).toEqual([WORKSPACE_ERROR_EVENT]);
    expect(eventsFor('tab-c')).toEqual([WORKSPACE_ERROR_EVENT]);
    expect(eventsFor('tab-d')).toEqual([OWNER_ERROR_EVENT]);
    // Served: its wipe is judged, by the user it names.
    expect(eventsFor('tab-e').map((e) => e.kind)).toEqual(['ready', 'error']);
    expect(handled.map((r) => r.kind)).toEqual(['boot']);
  });

  it('routes none of a refused tab’s later requests to the core, and does not count it as attached', async () => {
    const { handled, lead, ready } = leader();
    lead.handleTabRequest(bootAs('user-a'));
    ready();
    lead.onChannelMessage({ clientId: 'tab-c', req: bootAs('user-b'), type: 'req' });
    lead.onChannelMessage({ clientId: 'tab-c', type: 'hello' });
    for (const req of [
      { kind: 'flush' },
      { kind: 'subscribe', params: {}, projection: 'notes', subscriptionId: 'sub-1' },
      { kind: 'wipe' },
    ] satisfies StoreRequest[]) {
      lead.onChannelMessage({ clientId: 'tab-c', req, type: 'req' });
    }
    // A teardown evict goes through: the refused tab is not an attached tab that still needs data.
    lead.handleTabRequest({ kind: 'evict', reason: 'teardown', scope: { workspaceId: WS } });
    await waitFor(() => handled.length === 2);
    await waitFor(() => false, 3);
    expect(handled.map((r) => r.kind)).toEqual(['boot', 'evict']);
  });

  it("refuses a setAuth for another user in its own tab and passes on the store user's", async () => {
    const { handled, lead, ownTab, ready } = leader();
    lead.handleTabRequest(bootAs('user-a'));
    ready();
    const auth = {
      apiBaseUrl: 'https://api.example.test',
      kind: 'setAuth',
      token: 't',
      workspaceId: WS,
    };
    lead.handleTabRequest({ ...auth, kind: 'setAuth', userId: 'user-b' });
    lead.handleTabRequest({ ...auth, kind: 'setAuth', userId: 'user-a' });
    await waitFor(() => handled.length === 2);
    await waitFor(() => false, 3);

    expect(handled.map((r) => (r.kind === 'setAuth' ? r.userId : r.kind))).toEqual([
      'boot',
      'user-a',
    ]);
    expect(ownTab.filter(isOwnerError)).toHaveLength(1);
  });

  it('refuses a setAuth for another workspace in its own tab, and takes another spelling of its own', async () => {
    const { handled, lead, ownTab, ready } = leader();
    lead.handleTabRequest(bootAs('user-a'));
    ready();
    const auth = { apiBaseUrl: '/api', kind: 'setAuth', userId: 'user-a' } as const;
    const respelled = WS.toUpperCase();
    lead.handleTabRequest({ ...auth, requestId: 'r1', token: 'other', workspaceId: OTHER_WS });
    lead.handleTabRequest({ ...auth, token: 'own', workspaceId: respelled });
    lead.handleTabRequest({
      ...auth,
      requestId: 'r2',
      token: 't',
      userId: 'user-b',
      workspaceId: OTHER_WS,
    });
    await waitFor(() => handled.length === 2);
    await waitFor(() => false, 3);

    expect(handled.flatMap((r) => (r.kind === 'setAuth' ? [r.token] : []))).toEqual(['own']);
    // Another user is told of the owner alone.
    expect(ownTab.filter((e) => e.kind === 'error')).toEqual([
      { ...WORKSPACE_ERROR_EVENT, requestId: 'r1' },
      { ...OWNER_ERROR_EVENT, requestId: 'r2' },
    ]);
  });
});

describe('createLeader when its own boot fails for another reason', () => {
  function failingLeader(
    handle: (req: StoreRequest, emit: (e: StoreEvent) => void) => Promise<void>
  ) {
    const posted: ChannelMessage[] = [];
    const ownTab: StoreEvent[] = [];
    const onEnd = vi.fn();
    const lead = createLeader({
      channel: { close() {}, onmessage: null, postMessage: (m) => posted.push(m) },
      clientId: 'tab-a',
      createCore: (emit) => ({ handle: (req) => handle(req, emit), dispose: async () => {} }),
      emitToTab: (e) => ownTab.push(e),
      epoch: 1,
      onEnd,
    });
    const eventsFor = (clientId: string): StoreEvent[] =>
      posted.flatMap((m) => (m.type === 'event' && m.clientId === clientId ? [m.event] : []));
    return { eventsFor, lead, onEnd, ownTab };
  }

  it('gives the waiting and the later followers the same error, and stays the leader', async () => {
    const failure: StoreEvent = { kind: 'error', message: 'engine failed to open' };
    const { eventsFor, lead, onEnd } = failingLeader(async (req, emit) => {
      if (req.kind === 'boot') emit(failure);
    });
    lead.onChannelMessage({ clientId: 'tab-b', req: bootAs('user-a'), type: 'req' });
    lead.handleTabRequest(bootAs('user-a'));
    await waitFor(() => eventsFor('tab-b').length === 1);
    lead.onChannelMessage({ clientId: 'tab-c', req: bootAs('user-a'), type: 'req' });

    expect(eventsFor('tab-b')).toEqual([failure]);
    expect(eventsFor('tab-c')).toEqual([failure]);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('gives a tab of another workspace that error too, and runs no wipe of it', async () => {
    const failure: StoreEvent = { kind: 'error', message: 'engine failed to open' };
    const handled: string[] = [];
    const { eventsFor, lead, onEnd } = failingLeader(async (req, emit) => {
      handled.push(req.kind);
      if (req.kind === 'boot') emit(failure);
    });
    lead.handleTabRequest(bootAs('user-a'));
    const req = bootAs('user-a', { workspaceId: OTHER_WS });
    lead.onChannelMessage({ clientId: 'tab-b', req, type: 'req' });
    await waitFor(() => eventsFor('tab-b').length === 1);
    lead.onChannelMessage({ clientId: 'tab-b', req: { kind: 'wipe' }, type: 'req' });
    await waitFor(() => false, 5);

    expect(eventsFor('tab-b')).toEqual([failure]);
    expect(handled).toEqual(['boot']);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('answers its own tab and the waiting followers when the core throws on boot', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handled: string[] = [];
    const { eventsFor, lead, onEnd, ownTab } = failingLeader(async (req) => {
      handled.push(req.kind);
      if (req.kind === 'boot') throw new Error('schema error');
    });
    lead.onChannelMessage({ clientId: 'tab-b', req: bootAs('user-a'), type: 'req' });
    lead.handleTabRequest(bootAs('user-a'));
    // The queue goes on after the throw, so `dispose` still reaches the core.
    await lead.dispose();

    const failure = { kind: 'error', message: '[store] the store core failed to boot' };
    expect(ownTab).toEqual([failure]);
    expect(eventsFor('tab-b')).toEqual([failure]);
    expect(handled).toEqual(['boot', 'dispose']);
    expect(onEnd).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it.each([
    { name: 'a blocked WebAssembly', thrown: new WasmBlockedError() },
    {
      name: 'a missing pglite.wasm, without its address,',
      thrown: new WasmDownloadError({ cause: new Error('https://cdn.test/pglite.wasm?token=1') }),
    },
    { name: 'a mistake in the schema', thrown: new ClientSchemaError('remove intents') },
  ])('names $name to its own tab and the waiting followers', async ({ thrown }) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { eventsFor, lead, onEnd, ownTab } = failingLeader(async (req) => {
      if (req.kind === 'boot') throw thrown;
    });
    lead.onChannelMessage({ clientId: 'tab-b', req: bootAs('user-a'), type: 'req' });
    lead.handleTabRequest(bootAs('user-a'));
    await lead.dispose();

    const { failure, message } = thrown;
    const named = { kind: 'error', message, context: { failure } };
    expect(ownTab).toEqual([named]);
    expect(eventsFor('tab-b')).toEqual([named]);
    expect(onEnd).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it.each([StoreOwnerError, StoreWorkspaceError, SchemaDowngradeError])(
    'steps down when the core throws %o on boot, as when it reports it',
    async (Refusal) => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { eventsFor, lead, onEnd, ownTab } = failingLeader(async (req) => {
        if (req.kind === 'boot') throw new Refusal();
      });
      lead.onChannelMessage({ clientId: 'tab-b', req: bootAs('user-a'), type: 'req' });
      lead.handleTabRequest(bootAs('user-a'));
      await lead.dispose();

      const { failure, message } = new Refusal();
      expect(ownTab).toEqual([{ kind: 'error', message, context: { failure } }]);
      expect(eventsFor('tab-b')).toEqual([]); // the next leader answers it
      await waitFor(() => onEnd.mock.calls.length > 0);
      expect(onEnd).toHaveBeenCalledOnce();
      errors.mockRestore();
    }
  );

  it('sends nothing of a thrown error that only looks like one of its own', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { lead, ownTab } = failingLeader(async (req) => {
      if (req.kind === 'boot') {
        throw Object.assign(new Error('row of Jane Doe'), { failure: 'wasm-blocked' });
      }
    });
    lead.handleTabRequest(bootAs('user-a'));
    await lead.dispose();
    expect(ownTab).toEqual([{ kind: 'error', message: '[store] the store core failed to boot' }]);
    errors.mockRestore();
  });
});

describe('createFollower with a wipe pending', () => {
  it('re-sends its boot, then the wipe, and nothing else, to each new leader until one reports it done', () => {
    const posted: ChannelMessage[] = [];
    const follower = createFollower({
      channel: { close() {}, onmessage: null, postMessage: (m) => posted.push(m) },
      clientId: 'tab-b',
      emitToTab: () => {},
    });
    follower.handleTabRequest(bootAs('user-a'));
    follower.onChannelMessage({ epoch: 1, type: 'leader-announce' });
    follower.handleTabRequest({
      kind: 'subscribe',
      params: {},
      projection: 'notes',
      subscriptionId: 's',
    });
    follower.handleTabRequest({ kind: 'wipe' });
    posted.length = 0;

    follower.onChannelMessage({ epoch: 2, type: 'leader-announce' });
    expect(posted.flatMap((m) => (m.type === 'req' ? [m.req.kind] : []))).toEqual(['boot', 'wipe']);
    expect(follower.pendingWipe()).toEqual({ kind: 'wipe' });
  });
});

describe('createFollower under a leader that does not remove the data directory', () => {
  const follow = () => {
    const tab: StoreEvent[] = [];
    const follower = createFollower({
      channel: { close() {}, onmessage: null, postMessage: () => {} },
      clientId: 'tab-b',
      emitToTab: (e) => tab.push(e),
      onEnd: () => follower.dispose(),
    });
    follower.onChannelMessage({ epoch: 1, type: 'leader-announce' });
    follower.handleTabRequest({ kind: 'wipe' });
    return { follower, tab };
  };

  it('fails its wipe, though that leader reports closed first', () => {
    const { follower, tab } = follow();

    follower.onChannelMessage({ clientId: 'tab-b', event: { kind: 'closed' }, type: 'event' });
    expect(tab).toEqual([]); // `closed` would resolve `wipe()` before the outcome is known
    follower.onChannelMessage({ clientId: 'tab-b', type: 'wiped' });

    expect(tab).toEqual([
      expect.objectContaining({ context: { failure: 'wipe', request: 'wipe' } }),
      { kind: 'closed' },
    ]);
  });

  it('fails it when that leader ran the wipe of another tab', () => {
    const { follower, tab } = follow();

    follower.onChannelMessage({ clientId: 'tab-a', type: 'wiped' });

    expect(tab).toContainEqual(
      expect.objectContaining({ context: { failure: 'wipe', request: 'wipe' } })
    );
  });

  it('confirms a wipe whose leader removed the directory', () => {
    const { follower, tab } = follow();

    follower.onChannelMessage({ clientId: 'tab-b', type: 'wiped', removesDataDir: true });

    expect(tab).toEqual([{ kind: 'closed' }]);
  });
});

describe('createFollower after a wipe', () => {
  it('drops what it held for replay, tells its tab and ends', () => {
    const posted: ChannelMessage[] = [];
    const tab: StoreEvent[] = [];
    let ended = 0;
    const follower = createFollower({
      channel: { close() {}, onmessage: null, postMessage: (m) => posted.push(m) },
      clientId: 'tab-b',
      emitToTab: (e) => tab.push(e),
      onEnd: () => (ended += 1),
    });
    follower.onChannelMessage({ epoch: 1, type: 'leader-announce' });
    follower.handleTabRequest({
      kind: 'emit',
      spec: {
        id: 'i1',
        entityTable: 'notes',
        entityId: 'note-1',
        change: { title: 'typed before sign-out' },
        expectedRevision: 1,
        auditLabel: 'note.title.update',
        ts: 1,
      },
    });
    follower.handleTabRequest({
      kind: 'subscribe',
      params: {},
      projection: 'notes',
      subscriptionId: 's',
    });

    follower.onChannelMessage({ clientId: 'tab-a', type: 'wiped' });

    expect(tab).toEqual([expect.objectContaining({ context: { failure: 'store-wiped' } })]);
    expect(ended).toBe(1);
    expect(follower.heldRequests()).toEqual([]);
    expect(follower.activeSubscriptions()).toEqual([]);
  });
});

// The store core an application builds, cut down to what these tests drive: boot, emit, wipe.
const SCHEMA = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  title text
);
`,
  version: 1,
};

// The same schema as a later release of the application ships it.
const NEWER_SCHEMA = { ...SCHEMA, version: 2 };

function storeCore(engine: PgliteEngine, handled: string[], sent: string[], schema = SCHEMA) {
  return (emit: (event: StoreEvent) => void): StoreCore => {
    let coordinator: WritePathCoordinator<{ title: string }, string> | undefined;
    return {
      async handle(req) {
        handled.push(req.kind);
        if (req.kind === 'boot') {
          try {
            coordinator = await bootCoordinator<{ title: string }, string>({
              engine,
              schema,
              // Records each write sent, and never answers, so a sent write stays visible here.
              submit: {
                submit: (intent) => {
                  sent.push(intent.id);
                  return new Promise(() => {});
                },
              },
              userId: req.userId,
              workspaceId: req.workspaceId,
              ...(req.takeOver === undefined ? {} : { takeOver: req.takeOver }),
            });
            emit(READY);
          } catch (error) {
            const isRefusal =
              error instanceof StoreOwnerError ||
              error instanceof StoreWorkspaceError ||
              error instanceof SchemaDowngradeError;
            if (!isRefusal) throw error;
            emit({ kind: 'error', message: error.message, context: { failure: error.failure } });
          }
        } else if (req.kind === 'emit' && coordinator) {
          await coordinator.emit({
            ...req.spec,
            id: asIntentId(req.spec.id),
            entityId: asEntityId(req.spec.entityId),
          });
          emit({ kind: 'emitted', intentId: req.spec.id });
        } else if (req.kind === 'wipe' && coordinator) {
          await wipeStore({ coordinator, engine, schema });
          emit({ kind: 'closed' });
        } else if (req.kind === 'dispose') {
          emit({ kind: 'closed' }); // the engine is shared by every tab here, so it stays open
        }
      },
      async dispose() {},
    };
  };
}

// `createStoreCore` closes its engine before it reports a refused boot. A core of your own may keep it
// open until the `dispose`, and two engines must not have one directory open.
describe('a leader whose own boot is refused', () => {
  const SCHEMA_ERROR = new SchemaDowngradeError();
  const refusals: [string, StoreEvent][] = [
    ['another user', OWNER_ERROR_EVENT],
    ['another workspace', WORKSPACE_ERROR_EVENT],
    [
      'an older schema version',
      {
        kind: 'error',
        message: SCHEMA_ERROR.message,
        context: { failure: SCHEMA_ERROR.failure },
      },
    ],
  ];

  /** Tab A, whose core `refusal` refuses, and tab B, which waits for the lock. A's core answers its
   * `dispose` once `closed` resolves. */
  function twoTabs(refusal: StoreEvent, closed: Promise<void>) {
    const bus = createChannelBus();
    const locks = makeFakeLockManager();
    const log: string[] = [];
    const events: StoreEvent[] = [];
    const [a, b] = (['a', 'b'] as const).map((name) => {
      const runtime = createMultiTabRuntime({
        channel: bus.open(),
        createCore: (emit) => {
          log.push(`${name} creates its core`);
          return {
            dispose: async () => {},
            async handle(req) {
              if (req.kind === 'boot') emit(name === 'a' ? refusal : READY);
              if (req.kind !== 'dispose') return;
              if (name === 'a') await closed;
              log.push(`${name} closed its core`);
              emit({ kind: 'closed' });
            },
          };
        },
        dataDir: 'memory://notes',
        emitToTab: (event) => {
          if (name === 'a') events.push(event);
        },
        locks,
      });
      runtime.handleTabRequest(bootAs(`user-${name}`));
      return runtime;
    });
    return { a: a!, b: b!, events, log };
  }
  const IN_ORDER = ['a creates its core', 'a closed its core', 'b creates its core'];

  it.each(refusals)(
    'for %s passes the lock on after a core that closes at once',
    async (_why, refusal) => {
      const { b, log } = twoTabs(refusal, Promise.resolve());
      await waitFor(() => log.length === 3);
      expect(log).toEqual(IN_ORDER);
      await b.dispose();
    }
  );

  it.each(refusals)(
    'for %s passes the lock on only once a core that closes late has closed',
    async (_why, refusal) => {
      const { promise, resolve } = Promise.withResolvers<void>();
      const { b, log } = twoTabs(refusal, promise);
      await waitFor(() => false, 5);
      expect(log).toEqual(['a creates its core']);
      resolve();
      await waitFor(() => log.length === 3);
      expect(log).toEqual(IN_ORDER);
      await b.dispose();
    }
  );

  it('passes the lock on when closing the core fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { b, log } = twoTabs(OWNER_ERROR_EVENT, Promise.reject(new Error('close failed')));
    await waitFor(() => log.length === 2);
    expect(log).toEqual(['a creates its core', 'b creates its core']);
    await b.dispose();
    error.mockRestore();
  });

  it('answers what its tab asks meanwhile, a dispose included, once the core has closed', async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const { a, b, events, log } = twoTabs(OWNER_ERROR_EVENT, promise);
    await waitFor(() => events.some(isOwnerError));
    a.handleTabRequest({ kind: 'evict', reason: 'teardown', scope: { workspaceId: WS } });
    a.handleTabRequest({ kind: 'dispose' });
    const disposed = a.dispose();
    await waitFor(() => false, 5);
    expect(events.filter((e) => e.kind === 'closed')).toEqual([]);
    expect(log).toEqual(['a creates its core']);

    resolve();
    await disposed;
    await waitFor(() => log.length === 3);
    expect(log).toEqual(IN_ORDER);
    // The core's own, and one for each request.
    expect(events.filter((e) => e.kind === 'closed')).toHaveLength(3);
    await b.dispose();
  });
});

describe('createMultiTabRuntime with tabs of different users', () => {
  let engine: PgliteEngine | undefined;
  afterEach(async () => {
    await engine?.close();
    engine = undefined;
  });

  /** A channel over `inner` that keeps a `wiped` back until {@link deliver}: a browser may grant a
   *  lock before it delivers a message posted before that lock was released. */
  function holdingWiped(inner: ChannelLike) {
    const held: { data: unknown }[] = [];
    const channel: ChannelLike = {
      close: () => inner.close(),
      onmessage: null,
      postMessage: (msg) => inner.postMessage(msg),
    };
    inner.onmessage = (e) => {
      if ((e.data as ChannelMessage).type === 'wiped') held.push(e);
      else channel.onmessage?.(e);
    };
    return {
      channel,
      deliver: () => held.forEach((e) => channel.onmessage?.(e)),
      held,
    };
  }

  /** Opens tabs on one bus, one lock manager and one engine. */
  async function tabs(dataDir = 'memory://notes') {
    engine = await openEngine({ dataDir: 'memory://' });
    const shared = engine;
    const bus = createChannelBus();
    const locks = makeFakeLockManager();
    const sent: string[] = [];
    return {
      bus,
      engine: shared,
      sent,
      /** Opens a tab whose store core boots `schema`: the bundle that tab runs. */
      open(clientId: string, channel: ChannelLike = bus.open(), schema = SCHEMA) {
        const events: StoreEvent[] = [];
        const handled: string[] = [];
        // The tab's worker as `createStore` sees it: requests go to the runtime, events come back.
        const worker: WorkerLike = {
          onmessage: null,
          postMessage: (req) => runtime.handleTabRequest(req),
          terminate: () => {},
        };
        const runtime: MultiTabRuntime = createMultiTabRuntime({
          channel,
          clientId,
          createCore: storeCore(shared, handled, sent, schema),
          dataDir,
          emitToTab: (e) => {
            events.push(e);
            worker.onmessage?.({ data: e });
          },
          locks,
        });
        const isLeader = (): boolean => {
          const role = events.findLast((e) => e.kind === 'role');
          return role?.kind === 'role' && role.isLeader;
        };
        return { channel, events, handled, isLeader, runtime, worker };
      },
    };
  }

  const emitNote = (id: string): StoreRequest => ({
    kind: 'emit',
    spec: {
      id,
      entityTable: 'notes',
      entityId: '5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c',
      change: { title: 'written by user-a' },
      expectedRevision: 1,
      auditLabel: 'note.title.update',
      ts: 1,
    },
  });

  it('A leads, B joins: B is refused and never leads; the next tab of A leads when A closes', async () => {
    const t = await tabs();
    const a = t.open('tab-a');
    a.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => a.events.some((e) => e.kind === 'ready'));

    const b = t.open('tab-b');
    b.runtime.handleTabRequest(bootAs('user-b'));
    await waitFor(() => b.events.some(isOwnerError));
    b.runtime.handleTabRequest(emitNote('c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91'));
    expect(b.events.filter((e) => e.kind === 'ready')).toEqual([]);

    const a2 = t.open('tab-a2');
    a2.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => a2.events.some((e) => e.kind === 'ready'));

    await a.runtime.dispose();
    await waitFor(() => a2.isLeader());
    await waitFor(() => a2.events.filter((e) => e.kind === 'ready').length === 2);

    expect(a2.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(false);
    expect(b.handled).toEqual([]); // B's core never ran, so it never opened the store
    expect(a.handled).toEqual(['boot', 'dispose']); // B's emit never reached A's core
    expect(a2.handled).toEqual(['boot']);
    await a2.runtime.dispose();
  });

  it('B promoted before any leader judged it: its boot is refused, it steps down and A leads', async () => {
    const t = await tabs();
    const a = t.open('tab-a');
    a.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => a.events.some((e) => e.kind === 'ready'));
    a.runtime.handleTabRequest(emitNote('c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91'));
    await waitFor(() => a.handled.includes('emit'));
    a.channel.close(); // tab A goes silent before tab B's boot reaches it

    const b = t.open('tab-b');
    b.runtime.handleTabRequest(bootAs('user-b'));
    const a2 = t.open('tab-a2');
    a2.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => false, 3);

    await a.runtime.dispose(); // frees the lock: B is next in line, then A2
    await waitFor(() => a2.isLeader());
    await waitFor(() => a2.events.some((e) => e.kind === 'ready'));

    expect(b.events.filter(isOwnerError)).toHaveLength(1);
    expect(b.events.filter((e) => e.kind === 'ready')).toEqual([]);
    expect(b.handled).toEqual(['boot', 'dispose']);
    expect(a2.events.filter((e) => e.kind === 'error')).toEqual([]);
    expect(a2.handled).toEqual(['boot']);
    // B's refused boot deleted nothing: A's unsent write is still there for A2.
    expect((await loadIntents(t.engine, WS)).map((it) => it.id)).toEqual([
      'c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91',
    ]);
    await a2.runtime.dispose();
  });

  it('an old-bundle tab promoted first is refused for the downgrade, steps down, and a newer tab leads', async () => {
    const t = await tabs();
    const newer = t.open('tab-new', undefined, NEWER_SCHEMA);
    newer.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => newer.events.some((e) => e.kind === 'ready'));
    newer.runtime.handleTabRequest(emitNote('c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91'));
    await waitFor(() => newer.handled.includes('emit'));
    newer.channel.close(); // the leader goes silent before the old tab's boot reaches it

    const old = t.open('tab-old');
    const schedule = (fn: () => void): void => fn();
    const watchdog = { startTimer: () => () => {} };
    const base = {
      dataDir: 'memory://notes',
      userId: 'user-a',
      workspaceId: WS,
      schedule,
      watchdog,
    };
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const oldBoot = createStore<string>({ ...base, worker: old.worker }).catch((e: unknown) => e);
    const newer2 = t.open('tab-new2', undefined, NEWER_SCHEMA);
    newer2.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => false, 3);

    await newer.runtime.dispose(); // frees the lock: the old tab is next in line, then the newer one
    expect(await oldBoot).toBeInstanceOf(SchemaDowngradeError);
    await waitFor(() => newer2.isLeader());
    await waitFor(() => newer2.events.some((e) => e.kind === 'ready'));
    error.mockRestore();

    expect(old.events.filter((e) => e.kind === 'ready')).toEqual([]);
    await waitFor(() => old.handled.includes('dispose'));
    expect(old.handled).toEqual(['boot', 'dispose']);
    expect(newer2.events.filter((e) => e.kind === 'error')).toEqual([]);
    expect(newer2.handled).toEqual(['boot']);
    // The refused boot dropped nothing: the store is at the newer version with its unsent write.
    expect(await readSchemaVersion(t.engine)).toBe(2);
    expect((await loadIntents(t.engine, WS)).map((it) => it.id)).toEqual([
      'c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91',
    ]);
    await newer2.runtime.dispose();
  });

  it('with every tab on an old bundle, each is refused for the downgrade and none is left waiting', async () => {
    const t = await tabs();
    const newer = t.open('tab-new', undefined, NEWER_SCHEMA);
    newer.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => newer.events.some((e) => e.kind === 'ready'));
    await newer.runtime.dispose();

    const schedule = (fn: () => void): void => fn();
    const watchdog = { startTimer: () => () => {} };
    const base = {
      dataDir: 'memory://notes',
      userId: 'user-a',
      workspaceId: WS,
      schedule,
      watchdog,
    };
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const olds = [t.open('tab-old1'), t.open('tab-old2')];
    const boots = olds.map((tab) =>
      createStore<string>({ ...base, worker: tab.worker }).catch((e: unknown) => e)
    );
    for (const boot of boots) expect(await boot).toBeInstanceOf(SchemaDowngradeError);
    error.mockRestore();

    // Each refused tab stops serving: its core is disposed once the refused boot has returned.
    await waitFor(() => olds.every((tab) => tab.handled.includes('dispose')));
    for (const tab of olds) expect(tab.handled).toEqual(['boot', 'dispose']);
    expect(await readSchemaVersion(t.engine)).toBe(2);
  });

  it('a wipe from a follower is not skipped, closes the other tab and lets the next user in', async () => {
    const t = await tabs();
    const a = t.open('tab-a');
    a.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => a.events.some((e) => e.kind === 'ready'));
    const a2 = t.open('tab-a2');
    a2.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => a2.events.some((e) => e.kind === 'ready'));
    a2.runtime.handleTabRequest(emitNote('c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91'));

    a2.runtime.handleTabRequest({ kind: 'wipe' });
    await waitFor(() => a2.events.some((e) => e.kind === 'closed'));
    await waitFor(() => a.events.some((e) => e.kind === 'closed'));

    expect(a.handled).toEqual(['boot', 'emit', 'wipe']);
    expect(a2.events.filter((e) => e.kind === 'error')).toEqual([]);
    expect(a.events.filter((e) => e.kind === 'error')).toEqual([
      expect.objectContaining({ context: { failure: 'store-wiped' } }),
    ]);
    // The wiped tab answers what its application still sends without reaching a core.
    a.runtime.handleTabRequest({ changes: [], kind: 'sync', requestId: 'sync-1', table: 'notes' });
    expect(a.events.at(-1)).toMatchObject({
      kind: 'synced',
      requestId: 'sync-1',
      error: expect.any(String),
    });

    const b = t.open('tab-b');
    b.runtime.handleTabRequest(bootAs('user-b'));
    await waitFor(() => b.events.some((e) => e.kind === 'ready'));
    expect(b.isLeader()).toBe(true);
    expect(await loadIntents(t.engine, WS)).toEqual([]);
    await b.runtime.dispose();
  });

  it('a tab that hears of a wipe late does not lead the wiped store', async () => {
    const t = await tabs();
    const a = t.open('tab-a');
    a.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => a.events.some((e) => e.kind === 'ready'));
    const late = [holdingWiped(t.bus.open()), holdingWiped(t.bus.open())] as const;
    const asking = t.open('tab-a2', late[0].channel);
    const other = t.open('tab-a3', late[1].channel);
    for (const tab of [asking, other]) {
      tab.runtime.handleTabRequest(bootAs('user-a'));
      await waitFor(() => tab.events.some((e) => e.kind === 'ready'));
    }

    asking.runtime.handleTabRequest({ kind: 'wipe' });
    await waitFor(() => late.every(({ held }) => held.length === 1));
    await waitFor(() => false, 5); // time for a released lock to be granted
    for (const { deliver } of late) deliver();
    await waitFor(() => a.events.some((e) => e.kind === 'closed'));

    expect(a.handled).toEqual(['boot', 'wipe']);
    for (const tab of [asking, other]) {
      expect(tab.isLeader()).toBe(false);
      expect(tab.handled).toEqual([]); // neither opened the emptied store again
      expect(tab.events.at(-1)).toEqual({ kind: 'closed' });
    }
    expect(asking.events.filter((e) => e.kind === 'error')).toEqual([]);
    expect(other.events.filter((e) => e.kind === 'error')).toEqual([
      expect.objectContaining({ context: { failure: 'store-wiped' } }),
    ]);
  });

  it('B takes over the store of A with tabs of A attached: they close, B boots it empty, nothing of A is sent', async () => {
    const t = await tabs();
    const a = t.open('tab-a');
    a.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => a.events.some((e) => e.kind === 'ready'));
    const a2 = t.open('tab-a2');
    a2.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => a2.events.some((e) => e.kind === 'ready'));
    a.runtime.handleTabRequest(emitNote('c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91')); // unsent

    const b = t.open('tab-b');
    b.runtime.handleTabRequest(bootAs('user-b'));
    await waitFor(() => b.events.some(isOwnerError));
    // The application chooses to take the store over, from a new worker.
    const b2 = t.open('tab-b2');
    b2.runtime.handleTabRequest({ ...bootAs('user-b'), takeOver: true });
    await waitFor(() => b2.events.some((e) => e.kind === 'ready'));

    for (const tab of [a, a2]) {
      expect(tab.events.filter((e) => e.kind === 'error')).toEqual([
        expect.objectContaining({ context: { failure: 'store-wiped' } }),
      ]);
      expect(tab.events.at(-1)).toEqual({ kind: 'closed' });
    }
    expect(b2.isLeader()).toBe(true);
    expect(b2.events.filter((e) => e.kind === 'error' || e.kind === 'closed')).toEqual([]);
    expect(a.handled).toEqual(['boot', 'emit', 'wipe']);
    expect(await loadIntents(t.engine, WS)).toEqual([]);
    expect(t.sent).toEqual([]);
    await b2.runtime.dispose();
  });

  it('B takes over a store of A with no other tab open: its own boot drops it and adopts it', async () => {
    const t = await tabs();
    const a = t.open('tab-a');
    a.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => a.events.some((e) => e.kind === 'ready'));
    a.runtime.handleTabRequest(emitNote('c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91'));
    await waitFor(() => a.handled.includes('emit'));
    await a.runtime.dispose();

    const b = t.open('tab-b');
    b.runtime.handleTabRequest({ ...bootAs('user-b'), takeOver: true });
    await waitFor(() => b.events.some((e) => e.kind === 'ready'));
    expect(await loadIntents(t.engine, WS)).toEqual([]);
    expect(t.sent).toEqual([]);
    await b.runtime.dispose();
  });

  it('a wipe held by a follower whose leader died is run by that follower once promoted', async () => {
    const t = await tabs();
    const a = t.open('tab-a');
    a.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => a.events.some((e) => e.kind === 'ready'));
    const a2 = t.open('tab-a2');
    a2.runtime.handleTabRequest(bootAs('user-a'));
    await waitFor(() => a2.events.some((e) => e.kind === 'ready'));
    a.runtime.handleTabRequest(emitNote('c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91'));
    await waitFor(() => a.handled.includes('emit'));

    a.channel.close(); // the leader goes silent: the wipe below never reaches it
    a2.runtime.handleTabRequest({ kind: 'wipe' });
    await a.runtime.dispose();
    await waitFor(() => a2.handled.includes('wipe'));
    await waitFor(() => a2.events.some((e) => e.kind === 'closed'));

    expect(a.handled).toEqual(['boot', 'emit', 'dispose']);
    expect(a2.handled).toEqual(['boot', 'wipe']);
    const log = await t.engine.query<{ present: boolean }>(
      "SELECT to_regclass('intents') IS NOT NULL AS present"
    );
    expect(log.rows).toEqual([{ present: false }]);
  });

  it('every promise a handle returns settles in a tab whose store another tab wiped', async () => {
    const t = await tabs();
    const a = t.open('tab-a');
    const schedule = (fn: () => void): void => fn();
    const watchdog = { startTimer: () => () => {} };
    const base = {
      dataDir: 'memory://notes',
      userId: 'user-a',
      workspaceId: WS,
      schedule,
      watchdog,
    };
    const store = await createStore<string>({ ...base, worker: a.worker });
    const a2 = t.open('tab-a2');
    const other = await createStore<string>({ ...base, worker: a2.worker });

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await other.wipe();
    await waitFor(() => a.events.some((e) => e.kind === 'closed'));
    error.mockRestore();

    await expect(store.inspect()).rejects.toThrow('closed');
    await expect(store.source('notes').query({})).rejects.toThrow('closed');
    await expect(store.applyChanges('notes', [])).rejects.toThrow('closed');
    const unsaved = {
      id: 'c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91',
      entityTable: 'notes',
      entityId: '5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c',
      change: { title: 'written by user-a' },
      expectedRevision: 1,
      auditLabel: 'note.title.update',
      ts: 1,
    };
    await expect(store.emit(unsaved)).rejects.toMatchObject({ failure: 'closed' });
    await expect(store.wipe()).resolves.toBeUndefined();
  });

  // Node has no IndexedDB, so the removal of an `idb://` directory fails here.
  it('a wipe whose directory cannot be removed rejects in every tab that asks for one', async () => {
    const dataDir = 'idb://notes';
    const t = await tabs(dataDir);
    const open = (clientId: string) =>
      createStore<string>({
        dataDir,
        schedule: (fn) => fn(),
        userId: 'user-a',
        watchdog: { startTimer: () => () => {} },
        worker: t.open(clientId).worker,
        workspaceId: WS,
      });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const leader = await open('tab-a');
    const asking = await open('tab-b');
    const askingToo = await open('tab-c');
    const askingLater = await open('tab-d');

    const wipes = [asking.wipe(), askingToo.wipe(), leader.wipe()];
    for (const { status } of await Promise.allSettled(wipes)) expect(status).toBe('rejected');
    await expect(askingLater.wipe()).rejects.toThrow('failed to remove the data directory');
    error.mockRestore();
  });

  it('a takeover whose wipe could not remove the directory is refused', async () => {
    const dataDir = 'idb://notes';
    const t = await tabs(dataDir);
    const a = t.open('tab-a');
    a.runtime.handleTabRequest({ ...bootAs('user-a'), dataDir });
    await waitFor(() => a.events.some((e) => e.kind === 'ready'));

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const b = t.open('tab-b');
    b.runtime.handleTabRequest({ ...bootAs('user-b'), dataDir, takeOver: true });
    await waitFor(() => b.events.some((e) => e.kind === 'error'));
    await waitFor(() => a.events.some((e) => e.kind === 'closed'));
    error.mockRestore();

    expect(b.events.filter((e) => e.kind === 'error')).toEqual([
      expect.objectContaining({ context: { failure: 'wipe', request: 'wipe' } }),
    ]);
    expect(b.handled).toEqual([]);
  });

  describe('or of one user in two workspaces, on one directory in browser storage', () => {
    const INTENT = 'c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91';
    const dataDir = 'idb://notes';
    const boot = (more: Partial<TabBootRequest> = {}) => bootAs('user-a', { dataDir, ...more });
    const elsewhere = (more: Partial<TabBootRequest> = {}) =>
      boot({ workspaceId: OTHER_WS, ...more });
    const errorsOf = ({ events }: { events: StoreEvent[] }) =>
      events.filter((e) => e.kind === 'error');
    const isReady = ({ events }: { events: StoreEvent[] }) =>
      events.some((e) => e.kind === 'ready');
    type Tabs = Awaited<ReturnType<typeof tabs>>;
    const unsent = async (t: Tabs) => (await loadIntents(t.engine, WS)).map((it) => it.id);

    /** A tab of the first workspace, which leads and has stored a write that is not sent. */
    async function leading(t: Tabs) {
      const a = t.open('tab-a');
      a.runtime.handleTabRequest(boot());
      a.runtime.handleTabRequest(emitNote(INTENT));
      await waitFor(() => a.events.some((e) => e.kind === 'emitted'));
      return a;
    }

    it.each([[{}], [{ takeOver: true as const }]])(
      'a second tab in another workspace, with %o, is refused and never leads; one in the same shares the core',
      async (more) => {
        const t = await tabs(dataDir);
        const a = await leading(t);
        const b = t.open('tab-b');
        b.runtime.handleTabRequest(elsewhere(more));
        await waitFor(() => errorsOf(b).length > 0);
        b.runtime.handleTabRequest(emitNote('d1b9023f-8a4e-4c32-af66-1e7a3b5c9da2'));
        const a2 = t.open('tab-a2');
        a2.runtime.handleTabRequest(boot({ workspaceId: asWorkspaceId(WS.toUpperCase()) }));
        await waitFor(() => isReady(a2));

        expect(errorsOf(b)).toEqual([WORKSPACE_ERROR_EVENT]);
        expect(b.events.at(-1)).toEqual({ kind: 'closed' }); // its write rejects
        expect(a2.isLeader()).toBe(false);
        expect(a2.handled).toEqual([]);
        expect(a.handled).toEqual(['boot', 'emit']);
        expect(await unsent(t)).toEqual([INTENT]);

        await a.runtime.dispose();
        await waitFor(() => a2.isLeader());
        await waitFor(() => t.sent.length > 0);
        expect(b.handled).toEqual([]);
        expect(t.sent).toEqual([INTENT]);
        await a2.runtime.dispose();
      }
    );

    it.each([[{}], [{ takeOver: true as const }]])(
      'a later boot of another workspace, with %o, is refused, and the first still has its unsent write',
      async (more) => {
        const t = await tabs(dataDir);
        await (await leading(t)).runtime.dispose();
        const b = t.open('tab-b');
        b.runtime.handleTabRequest(elsewhere(more));
        await waitFor(() => b.handled.includes('dispose'));
        expect(errorsOf(b)).toEqual([WORKSPACE_ERROR_EVENT]);
        expect(isReady(b)).toBe(false);
        expect(b.handled).toEqual(['boot', 'dispose']);
        expect(t.sent).toEqual([]);
        expect(await unsent(t)).toEqual([INTENT]);

        const a = t.open('tab-a2');
        a.runtime.handleTabRequest(boot());
        await waitFor(() => t.sent.length > 0);
        expect(errorsOf(a)).toEqual([]);
        expect(a.isLeader()).toBe(true);
        expect(t.sent).toEqual([INTENT]);
        await a.runtime.dispose();
      }
    );

    it('a tab that leads before any leader judged it is refused, runs no wipe it held, and steps down', async () => {
      const t = await tabs(dataDir);
      const a = await leading(t);
      a.channel.close(); // it goes silent before the boot of tab B reaches it
      const b = t.open('tab-b');
      b.runtime.handleTabRequest(elsewhere());
      b.runtime.handleTabRequest({ kind: 'wipe' });
      const a2 = t.open('tab-a2');
      a2.runtime.handleTabRequest(boot());
      await waitFor(() => false, 3);

      await a.runtime.dispose(); // frees the lock: B is next in line, then A2
      await waitFor(() => isReady(a2));

      expect(errorsOf(b)).toEqual([WORKSPACE_ERROR_EVENT]);
      expect(b.events.at(-1)).toEqual({ kind: 'closed' });
      expect(b.handled).toEqual(['boot', 'dispose']);
      expect(errorsOf(a2)).toEqual([]);
      expect(a2.isLeader()).toBe(true);
      expect(await unsent(t)).toEqual([INTENT]);
      await a2.runtime.dispose();
    });

    it('another user in another workspace is told of the owner alone, by a leader and by the store', async () => {
      const t = await tabs(dataDir);
      const a = await leading(t);
      const b = t.open('tab-b');
      b.runtime.handleTabRequest(elsewhere({ userId: 'user-b' }));
      await waitFor(() => errorsOf(b).length > 0);
      await a.runtime.dispose();
      const later = t.open('tab-c');
      later.runtime.handleTabRequest(elsewhere({ userId: 'user-b' }));
      await waitFor(() => errorsOf(later).length > 0);
      for (const tab of [b, later]) expect(errorsOf(tab)).toEqual([OWNER_ERROR_EVENT]);
    });
  });
});

// `emit()` resolves once the leader's store core has stored the write, whichever tab made it, and
// rejects when the core could not store it. A write a follower holds while its leader goes away is
// stored by the next leader, and the promise waits for that answer.
describe('StoreHandle.emit across tabs', () => {
  let engine: PgliteEngine | undefined;
  afterEach(async () => {
    await engine?.close();
    engine = undefined;
  });

  const schedule = (fn: () => void): void => fn();
  const watchdog = { startTimer: () => () => {} };
  const options = {
    dataDir: 'memory://notes',
    userId: 'user-a',
    workspaceId: WS,
    schedule,
    watchdog,
  };
  const note = (id: string, entityId = '5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c') => ({
    id,
    entityTable: 'notes',
    entityId,
    change: { title: 'typed' },
    expectedRevision: 1,
    auditLabel: 'note.title.update',
    ts: 1,
  });

  /** Tabs on one bus, lock manager and engine, each with a store handle over its runtime. */
  async function tabs() {
    engine = await openEngine({ dataDir: 'memory://' });
    const shared = engine;
    const bus = createChannelBus();
    const locks = makeFakeLockManager();
    return {
      stored: async () => (await loadIntents(shared, WS)).map((it) => it.id),
      async open(clientId: string) {
        const channel = bus.open();
        const worker: WorkerLike = {
          onmessage: null,
          postMessage: (req) => runtime.handleTabRequest(req),
          terminate: () => {},
        };
        const runtime: MultiTabRuntime = createMultiTabRuntime({
          channel,
          clientId,
          createCore: storeCore(shared, [], []),
          dataDir: 'memory://notes',
          emitToTab: (e) => worker.onmessage?.({ data: e }),
          locks,
        });
        const store = await createStore<string>({ ...options, worker });
        return { channel, runtime, store };
      },
    };
  }

  it('resolves once the write is stored, in the leader tab and in a follower tab', async () => {
    const t = await tabs();
    const a = await t.open('tab-a');
    const b = await t.open('tab-b');

    await a.store.emit(note('c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91'));
    expect(await t.stored()).toEqual(['c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91']);
    await b.store.emit(note('d1b9123f-8a4e-4c32-8f66-1e7a3b5c9d02'));
    expect(await t.stored()).toContain('d1b9123f-8a4e-4c32-8f66-1e7a3b5c9d02');
  });

  it('rejects with EmitError when the leader could not store the write', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = await tabs();
    await t.open('tab-a');
    const b = await t.open('tab-b');

    // The entity id is not a uuid, so the `intents` insert fails and the coordinator rolls it back.
    const error = await b.store
      .emit(note('c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91', 'not-a-uuid'))
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EmitError);
    expect(error).toMatchObject({ failure: 'not-stored' });
    expect(await t.stored()).toEqual([]);
    errors.mockRestore();
  });

  it('waits through a leader change: a write held by a follower is stored by the next leader', async () => {
    const t = await tabs();
    const a = await t.open('tab-a');
    const b = await t.open('tab-b');
    a.channel.close(); // the leader goes silent before it sees the write

    let settled = false;
    const saved = b.store.emit(note('c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91')).then(() => {
      settled = true;
    });
    await waitFor(() => false, 5);
    expect(settled).toBe(false);

    await a.runtime.dispose(); // its lock passes to tab B, which stores the write itself
    await saved;
    expect(await t.stored()).toEqual(['c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91']);
  });
});
