// What happens to requests around a leader change and a closing tab: each reaches the core of exactly
// one leader, in the order it was made, a closing leader takes nothing more, `destroy()` on the
// leader closes its core, and a tab that left stays gone.
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createStore, type WorkerLike } from '../client.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import { bootCoordinator } from '../intent/bindings.js';
import type { WritePathCoordinator } from '../intent/coordinator.js';
import { loadIntents } from '../intent/store.js';
import type { StoreCore, StoreEvent, StoreRequest } from '../protocol.js';
import { createLeader } from './leader.js';
import type { ChannelLike, ChannelMessage } from './protocol.js';
import { createMultiTabRuntime, type MultiTabRuntime } from './runtime.js';
import { bootTabs, createChannelBus, makeFakeLockManager, waitFor } from './testing.js';

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const NOTE = '5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c';
const FIRST = 'c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91';
const SECOND = 'd1b9123f-8a4e-4c32-8f66-1e7a3b5c9d02';
const DIR = 'idb://notes';
const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false };
const BOOT: StoreRequest = { kind: 'boot', dataDir: DIR, userId: 'user-a', workspaceId: WS };
const REVOKE: StoreRequest = { kind: 'evict', reason: 'revoked', scope: { workspaceId: WS } };
const TEARDOWN: StoreRequest = { kind: 'evict', reason: 'teardown', scope: { workspaceId: WS } };
const EVICT_PROJECT: StoreRequest = {
  kind: 'evict-project',
  scope: { projectId: asProjectId('0b7e2c4d-1a3f-4e5b-8c6d-9e0f1a2b3c4d') },
};
const emitOf = (id: string, title = id): StoreRequest => ({
  kind: 'emit',
  spec: {
    id,
    entityId: NOTE,
    change: { title },
    expectedRevision: 1,
    auditLabel: 'note.title.update',
    ts: 1,
  },
});
const settle = (): Promise<void> => waitFor(() => false, 5);

/** A core that records its requests and answers the ones a tab waits on. */
const recordingCore =
  (handled: StoreRequest[], closing: Promise<void> = Promise.resolve()) =>
  (emit: (event: StoreEvent) => void): StoreCore => ({
    async handle(req) {
      handled.push(req);
      if (req.kind === 'boot') emit(READY);
      else if (req.kind === 'emit') emit({ kind: 'emitted', intentId: req.spec.id });
      else if (req.kind === 'inspect') {
        emit({
          kind: 'inspection',
          snapshot: { conflicts: [], intents: [], subscriptions: [], traces: [] },
        });
      } else if (req.kind === 'dispose') {
        await closing;
        emit({ kind: 'closed' });
      }
    },
    async dispose() {},
  });

interface Tab {
  channel: ChannelLike;
  events: StoreEvent[];
  handled: StoreRequest[];
  isLeader: () => boolean;
  runtime: MultiTabRuntime;
  worker: WorkerLike;
}

/** Opens tabs on one bus and one lock manager. */
function browser() {
  const bus = createChannelBus();
  const locks = makeFakeLockManager();
  return {
    open(clientId: string, createCore?: (emit: (event: StoreEvent) => void) => StoreCore): Tab {
      const channel = bus.open();
      const events: StoreEvent[] = [];
      const handled: StoreRequest[] = [];
      const worker: WorkerLike = {
        onmessage: null,
        postMessage: (req) => runtime.handleTabRequest(req),
        terminate: () => {},
      };
      const runtime: MultiTabRuntime = createMultiTabRuntime({
        channel,
        clientId,
        createCore: createCore ?? recordingCore(handled),
        dataDir: DIR,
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

const boot = async (tab: Tab): Promise<void> => {
  tab.runtime.handleTabRequest(BOOT);
  await waitFor(() => tab.events.some((e) => e.kind === 'ready'));
  expect(tab.events.some((e) => e.kind === 'ready')).toBe(true);
};
const kinds = (requests: readonly StoreRequest[]): string[] => requests.map((r) => r.kind);
/** What a tab's core handled besides its boots. */
const served = (tab: Tab): string[] => kinds(tab.handled).filter((kind) => kind !== 'boot');

const storeOptions = {
  dataDir: DIR,
  schedule: (fn: () => void): void => fn(),
  userId: 'user-a',
  watchdog: { startTimer: () => () => {} },
  workspaceId: WS,
};

describe('destroy() on the leader tab', () => {
  it('resolves on closed, disposes the core once, and a waiting follower leads', async () => {
    const tabs = browser();
    const a = tabs.open('tab-a');
    const store = await createStore({ ...storeOptions, worker: a.worker });
    const b = tabs.open('tab-b');
    await boot(b);
    expect(a.isLeader()).toBe(true);

    let destroyed = false;
    void store.destroy().then(() => (destroyed = true));
    await waitFor(() => destroyed); // far below the 8 s after which destroy() gives up
    expect(destroyed).toBe(true);
    await a.runtime.dispose(); // an author's own call finds it closed
    await waitFor(() => b.isLeader());

    expect(kinds(a.handled)).toEqual(['boot', 'dispose']);
    expect(a.events.filter((e) => e.kind === 'closed')).toHaveLength(1);
    expect(b.isLeader()).toBe(true);
  });

  it('answers a wipe that arrives after the dispose as failed, never as done', async () => {
    const a = browser().open('tab-a');
    await boot(a);
    a.runtime.handleTabRequest({ kind: 'dispose' });
    a.runtime.handleTabRequest({ kind: 'wipe' });
    await waitFor(() => a.events.some((e) => e.kind === 'closed'));

    expect(kinds(a.handled)).toEqual(['boot', 'dispose']);
    const answers = a.events.filter((e) => e.kind === 'error' || e.kind === 'closed');
    expect(answers[0]).toMatchObject({ kind: 'error', context: { failure: 'wipe' } });
    expect(answers[1]).toEqual({ kind: 'closed' });
  });
});

describe('an emit sent while the leader changes', () => {
  let engine: PgliteEngine | undefined;
  afterEach(async () => {
    await engine?.close();
    engine = undefined;
  });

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
);`,
    version: 1,
  };

  it('is applied once and in order when the new leader leads before the follower hears of it', async () => {
    const shared = (engine = await openEngine({ dataDir: 'memory://' }));
    const sent: string[] = [];
    const flushed: string[] = [];
    const coreOf =
      (name: string) =>
      (emit: (event: StoreEvent) => void): StoreCore => {
        let coordinator: WritePathCoordinator<{ title: string }> | undefined;
        return {
          async handle(req) {
            if (req.kind === 'boot') {
              coordinator = await bootCoordinator<{ title: string }>({
                engine: shared,
                schema: SCHEMA,
                submit: {
                  submit: async (intent) => {
                    sent.push(intent.id);
                    return { type: 'ack', serverRevision: 2, rebaseSiblings: true };
                  },
                },
                userId: req.userId,
                workspaceId: req.workspaceId,
              });
              emit(READY);
            } else if (req.kind === 'emit') {
              await coordinator?.emit({
                ...req.spec,
                id: asIntentId(req.spec.id),
                entityId: asEntityId(req.spec.entityId),
              });
              emit({ kind: 'emitted', intentId: req.spec.id });
            } else if (req.kind === 'flush') {
              await coordinator?.flush();
              flushed.push(name);
            } else if (req.kind === 'dispose') emit({ kind: 'closed' });
          },
          async dispose() {},
        };
      };
    const tabs = browser();
    const a = tabs.open('tab-a', coreOf('tab-a'));
    await boot(a);
    const c = tabs.open('tab-c', coreOf('tab-c'));
    await boot(c);
    const b = tabs.open('tab-b', coreOf('tab-b'));
    await boot(b);

    // Tab C takes the lock, but its announcement has not been handled in tab B yet.
    const receive = b.channel.onmessage;
    const waiting: { data: unknown }[] = [];
    b.channel.onmessage = (e) => waiting.push(e);
    await a.runtime.dispose();
    await waitFor(() => c.isLeader() && c.events.filter((e) => e.kind === 'ready').length === 2);
    b.runtime.handleTabRequest(emitOf(FIRST, 'first'));
    b.runtime.handleTabRequest(emitOf(SECOND, 'second'));
    b.runtime.handleTabRequest({ kind: 'flush' });
    await waitFor(() => flushed.length > 0, 30);
    b.channel.onmessage = receive;
    for (const message of waiting) receive?.(message);
    await waitFor(() => flushed.length > 0);
    await waitFor(() => false, 30);

    expect(c.isLeader()).toBe(true);
    expect(flushed).toEqual(['tab-c']);
    expect(sent).toEqual([SECOND]); // the first was replaced before it was ever sent
    expect((await loadIntents(shared, WS)).map((it) => it.id)).toEqual([SECOND]);
  });
});

describe('a request that reaches a closing leader', () => {
  it('does not run on its core; an emit among them is stored by the next leader', async () => {
    const { promise: engineClosed, resolve: closeEngine } = Promise.withResolvers<void>();
    const tabs = browser();
    const handledA: StoreRequest[] = [];
    const a = tabs.open('tab-a', recordingCore(handledA, engineClosed));
    await boot(a);
    const b = tabs.open('tab-b');
    await boot(b);

    const disposed = a.runtime.dispose();
    await waitFor(() => handledA.length === 2);
    b.runtime.handleTabRequest(emitOf(FIRST));
    b.runtime.handleTabRequest({ kind: 'flush' });
    await settle();
    expect(kinds(handledA)).toEqual(['boot', 'dispose']);

    closeEngine();
    await disposed;
    await waitFor(() => served(b).length === 2);
    expect(kinds(handledA)).toEqual(['boot', 'dispose']);
    expect(a.events.at(-1)).toEqual({ kind: 'closed' });
    expect(b.events.filter((e) => e.kind === 'closed' || e.kind === 'error')).toEqual([]);
    expect(b.handled.slice(1)).toEqual([emitOf(FIRST), { kind: 'flush' }]);
  });
});

describe('requests sent while no leader is listening', () => {
  const held: StoreRequest[] = [
    emitOf(FIRST),
    REVOKE,
    EVICT_PROJECT,
    { intentId: FIRST, kind: 'resolveConflict' },
    { intentId: FIRST, kind: 'acknowledgeReject' },
    { intentId: FIRST, kind: 'retryUnanswered' },
    { intentId: FIRST, kind: 'discardUnanswered' },
    { kind: 'flush' },
    { kind: 'inspect' },
  ];

  /** A leads; the next tab in line leads after it. B, the sender, is that tab or a third one. */
  async function leaderGoesSilent(next: 'the sender' | 'another tab') {
    const tabs = browser();
    const a = tabs.open('tab-a');
    await boot(a);
    const c = next === 'another tab' ? tabs.open('tab-c') : undefined;
    if (c) await boot(c);
    const b = tabs.open('tab-b');
    await boot(b);
    return { a, b, nextLeader: c ?? b };
  }

  it.each(['the sender', 'another tab'] as const)(
    'reach the next leader once, in order, when it is %s',
    async (next) => {
      const { a, b, nextLeader } = await leaderGoesSilent(next);
      a.channel.close(); // the leader dies: nothing reaches it any more
      for (const req of held) b.runtime.handleTabRequest(req);
      await a.runtime.dispose(); // frees its lock
      await waitFor(() => b.events.some((e) => e.kind === 'inspection'));
      await settle();

      expect(nextLeader.isLeader()).toBe(true);
      expect(nextLeader.handled.filter((r) => r.kind !== 'boot')).toEqual(held);
      expect(served(a)).toEqual(['dispose']);
      expect(b.events.filter((e) => e.kind === 'inspection')).toHaveLength(1);
    }
  );

  it('are not sent again to a next leader once a leader has handled them', async () => {
    const { a, b } = await leaderGoesSilent('the sender');
    for (const req of held) b.runtime.handleTabRequest(req);
    await waitFor(() => a.handled.length === held.length + 1);
    await settle();
    await a.runtime.dispose();
    await waitFor(() => b.isLeader());
    await settle();

    expect(b.isLeader()).toBe(true);
    expect(served(b)).toEqual([]);
  });

  it('drop a teardown eviction, which keeps the data', async () => {
    const { a, b } = await leaderGoesSilent('the sender');
    a.channel.close();
    b.runtime.handleTabRequest(TEARDOWN);
    b.runtime.handleTabRequest(REVOKE);
    await a.runtime.dispose();
    await waitFor(() => served(b).length > 0);
    await settle();

    expect(b.handled.filter((r) => r.kind === 'evict')).toEqual([REVOKE]);
  });
});

describe('a tab that closed', () => {
  it('stays gone when its application unsubscribes after destroy()', async () => {
    const tabs = browser();
    const a = tabs.open('tab-a');
    await boot(a);
    const b = tabs.open('tab-b');
    const store = await createStore({ ...storeOptions, worker: b.worker });
    const off = store.source('notes').subscribe({}, () => {});
    await waitFor(() => a.handled.some((r) => r.kind === 'subscribe'));

    void store.destroy();
    off();
    await settle();
    a.runtime.handleTabRequest(TEARDOWN);
    await settle();

    // The eviction is skipped while another tab is attached, so it runs only if tab B is gone.
    expect(kinds(a.handled)).toEqual(['boot', 'subscribe', 'unsubscribe', 'evict']);
  });
});

describe('createLeader and requests it must not take', () => {
  async function bootedLeader() {
    const handled: StoreRequest[] = [];
    const posted: ChannelMessage[] = [];
    const channel: ChannelLike = {
      close() {},
      onmessage: null,
      postMessage: (m) => posted.push(m),
    };
    const lead = createLeader({
      channel,
      clientId: 'tab-a',
      createCore: recordingCore(handled),
      emitToTab: () => {},
      epoch: 7,
    });
    await bootTabs(lead, ['tab-b']);
    handled.length = 0;
    posted.length = 0;
    return { handled, lead, posted };
  }

  it('a request from a tab that said gone neither runs nor attaches it again', async () => {
    const { handled, lead } = await bootedLeader();
    lead.onChannelMessage({ clientId: 'tab-b', type: 'hello' });
    lead.onChannelMessage({ clientId: 'tab-b', type: 'gone' });
    lead.onChannelMessage({ clientId: 'tab-b', req: { kind: 'flush' }, type: 'req' });
    lead.handleTabRequest(TEARDOWN);
    await settle();
    expect(handled).toEqual([TEARDOWN]);
  });

  it('a request sent to an earlier leader does not run, and its tab hears of this leader', async () => {
    const { handled, lead, posted } = await bootedLeader();
    lead.onChannelMessage({ clientId: 'tab-b', req: { kind: 'flush' }, to: 6, type: 'req' });
    lead.onChannelMessage({ clientId: 'tab-b', req: REVOKE, reqId: 'r-1', to: 7, type: 'req' });
    await settle();
    expect(handled).toEqual([REVOKE]);
    expect(posted).toEqual([
      { epoch: 7, type: 'leader-announce' },
      { clientId: 'tab-b', reqId: 'r-1', type: 'handled' },
    ]);
  });
});
