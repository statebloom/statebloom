// One store belongs to one user, across tabs too. The leader answers a follower's boot only once its
// own boot has gone through, and refuses a tab of another user; a refused tab never leads. A leader
// whose own boot the store refuses steps down so a tab of the store's user can lead. A wipe is never
// skipped and closes every tab. The runtime tests drive a store core over one shared PGlite engine,
// which stands in for one `dataDir` opened by several tabs.
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openEngine, type PgliteEngine } from '../engine.js';
import { bootCoordinator, wipeStore } from '../intent/bindings.js';
import type { WritePathCoordinator } from '../intent/coordinator.js';
import { loadIntents } from '../intent/store.js';
import type { StoreCore, StoreEvent, StoreRequest } from '../protocol.js';
import { StoreOwnerError } from '../store-owner.js';
import { createFollower } from './follower.js';
import { createLeader } from './leader.js';
import type { ChannelLike, ChannelMessage } from './protocol.js';
import { createMultiTabRuntime, type MultiTabRuntime } from './runtime.js';
import { createStore, type WorkerLike } from '../client.js';
import { createChannelBus, makeFakeLockManager, waitFor } from './testing.js';

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false };
const bootAs = (userId: string): Extract<StoreRequest, { kind: 'boot' }> => ({
  kind: 'boot',
  dataDir: 'idb://notes',
  userId,
  workspaceId: WS,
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

  it('answers its own tab and the waiting followers when the core throws on boot', async () => {
    const { eventsFor, lead, ownTab } = failingLeader(async (req) => {
      if (req.kind === 'boot') throw new Error('schema error');
    });
    lead.onChannelMessage({ clientId: 'tab-b', req: bootAs('user-a'), type: 'req' });
    lead.handleTabRequest(bootAs('user-a'));
    // The queue still stops at the throw, as it does for any request; `dispose` surfaces it.
    await expect(lead.dispose()).rejects.toThrow('schema error');

    const failure = { kind: 'error', message: '[store] the store core failed to boot' };
    expect(ownTab).toEqual([failure]);
    expect(eventsFor('tab-b')).toEqual([failure]);
  });
});

describe('createFollower with a wipe pending', () => {
  it('re-sends the wipe, and nothing else, to each new leader until one reports it done', () => {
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
    expect(posted.flatMap((m) => (m.type === 'req' ? [m.req.kind] : []))).toEqual(['wipe']);
    expect(follower.pendingWipe()).toEqual({ kind: 'wipe' });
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
    expect(follower.unackedEmits()).toEqual([]);
    expect(follower.activeSubscriptions()).toEqual([]);
  });
});

// The store core an application builds, cut down to what these tests drive: boot, emit, wipe.
const SCHEMA = {
  sql: `CREATE TABLE intents (
  id uuid PRIMARY KEY,
  entity_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  change jsonb NOT NULL,
  expected_revision integer NOT NULL,
  audit_label text NOT NULL,
  status text NOT NULL,
  server_revision integer,
  conflict_snapshot jsonb,
  ts bigint NOT NULL
);

CREATE TABLE notes (
  id uuid PRIMARY KEY,
  title text
);
`,
  version: 1,
};

function storeCore(engine: PgliteEngine, handled: string[], sent: string[]) {
  return (emit: (event: StoreEvent) => void): StoreCore => {
    let coordinator: WritePathCoordinator<{ title: string }> | undefined;
    return {
      async handle(req) {
        handled.push(req.kind);
        if (req.kind === 'boot') {
          try {
            coordinator = await bootCoordinator<{ title: string }>({
              engine,
              schema: SCHEMA,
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
            if (!(error instanceof StoreOwnerError)) throw error;
            emit({ kind: 'error', message: error.message, context: { failure: error.failure } });
          }
        } else if (req.kind === 'emit' && coordinator) {
          await coordinator.emit({
            ...req.spec,
            id: asIntentId(req.spec.id),
            entityId: asEntityId(req.spec.entityId),
          });
        } else if (req.kind === 'wipe' && coordinator) {
          await wipeStore({ coordinator, engine, schema: SCHEMA, workspaceId: WS });
          emit({ kind: 'closed' });
        } else if (req.kind === 'dispose') {
          emit({ kind: 'closed' }); // the engine is shared by every tab here, so it stays open
        }
      },
      async dispose() {},
    };
  };
}

describe('createMultiTabRuntime with tabs of different users', () => {
  let engine: PgliteEngine | undefined;
  afterEach(async () => {
    await engine?.close();
    engine = undefined;
  });

  /** Opens tabs on one bus, one lock manager and one engine. */
  async function tabs() {
    engine = await openEngine({ dataDir: 'memory://' });
    const shared = engine;
    const bus = createChannelBus();
    const locks = makeFakeLockManager();
    const sent: string[] = [];
    return {
      engine: shared,
      sent,
      open(clientId: string, channel: ChannelLike = bus.open()) {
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
          createCore: storeCore(shared, handled, sent),
          dataDir: 'idb://notes',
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
    a.runtime.handleTabRequest({ changes: [], kind: 'sync', syncId: 'sync-1', table: 'notes' });
    expect(a.events.at(-1)).toMatchObject({
      kind: 'synced',
      syncId: 'sync-1',
      error: expect.any(String),
    });

    const b = t.open('tab-b');
    b.runtime.handleTabRequest(bootAs('user-b'));
    await waitFor(() => b.events.some((e) => e.kind === 'ready'));
    expect(b.isLeader()).toBe(true);
    expect(await loadIntents(t.engine, WS)).toEqual([]);
    await b.runtime.dispose();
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
    const base = { dataDir: 'idb://notes', userId: 'user-a', workspaceId: WS, schedule, watchdog };
    const store = await createStore({ ...base, worker: a.worker });
    const a2 = t.open('tab-a2');
    const other = await createStore({ ...base, worker: a2.worker });

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await other.wipe();
    await waitFor(() => a.events.some((e) => e.kind === 'closed'));
    error.mockRestore();

    await expect(store.inspect()).rejects.toThrow('closed');
    await expect(store.source('notes').query({})).rejects.toThrow('closed');
    await expect(store.applyChanges('notes', [])).rejects.toThrow('closed');
    await expect(store.wipe()).resolves.toBeUndefined();
  });
});
