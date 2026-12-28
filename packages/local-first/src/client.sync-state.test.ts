// `StoreHandle.subscribeSyncState` and `syncState()`: a worker-tier page reads the writes that did
// not go through and the ones being retried from the handle, in the shapes the coordinator lists
// them, so a reject notice and a sync status line need nothing else. The tests drive a store core
// over a real coordinator and PGlite engine, through the multi-tab runtime, alone and as a follower.
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStore, type StoreHandle, type WorkerLike } from './client.js';
import { openEngine, type PgliteEngine } from './engine.js';
import { bootCoordinator, wipeStore } from './intent/bindings.js';
import type { SyncState, WritePathCoordinator } from './intent/coordinator.js';
import type { ServerResult } from './intent/machine.js';
import { createMultiTabRuntime, type MultiTabRuntime } from './multitab/runtime.js';
import { createChannelBus, makeFakeLockManager } from './multitab/testing.js';
import type { StoreCore, StoreEvent } from './protocol.js';
import { createSyncStateFeed, type SyncStateFeed } from './sync-state.js';

interface Note {
  title: string;
}

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const SCHEMA = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  title text
);
`,
  version: 1,
};
const W1 = 'c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91';
const W2 = 'd1b9123f-8a4e-4c32-8f66-1e7a3b5c9d02';
const W3 = 'e2c0234a-9b5f-4d43-9a77-2f8b4c6d0e13';
const W4 = 'f3d1345b-0c6a-4e54-8b88-3a9c5d7e1f24';
const ACK: ServerResult<Note> = { type: 'ack', serverRevision: 2, rebaseSiblings: false };
const REFUSE: ServerResult<Note> = { type: 'reject' };
const RETRY: ServerResult<Note> = { type: 'retry', retryAfterMs: 1000 };

const note = (id: string) => ({
  id,
  entityTable: 'notes',
  entityId: '5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c',
  change: { title: 'typed' },
  expectedRevision: 1,
  auditLabel: 'note.title.update',
  ts: 1,
});

/** What a state lists, by intent id: enough to tell one state from another. */
interface Summary {
  pending: number;
  rejects: string[];
  retrying: string[];
}

const summary = (state: SyncState<unknown> | undefined): Summary | undefined =>
  state && {
    pending: state.pending,
    rejects: state.rejects.map((reject) => `${reject.intentId}:${reject.reason}`),
    retrying: state.retrying.map((entry) => `${entry.intentId}:${entry.attempt}`),
  };

/**
 * The server and the coordinator's retry timer, shared by every tab's store core: `verdicts` are
 * the server's answers in order (a submit with none left never answers), and `due` holds the
 * coordinator's delayed re-flushes, run by the test.
 */
interface Server {
  readonly due: Array<() => void>;
  readonly verdicts: Array<ServerResult<Note>>;
}

function harness() {
  const verdicts: Array<ServerResult<Note>> = [];
  const due: Array<() => void> = [];
  const storeCore =
    (engine: PgliteEngine) =>
    (emit: (event: StoreEvent) => void): StoreCore => {
      let coordinator: WritePathCoordinator<Note, string> | undefined;
      let feed: SyncStateFeed | undefined;
      return {
        async handle(req) {
          if (req.kind === 'boot') {
            coordinator = await bootCoordinator<Note, string>({
              engine,
              schema: SCHEMA,
              retryAttemptCap: 1,
              scheduleRetry: (fn) => due.push(fn),
              submit: {
                submit: () => {
                  const verdict = verdicts.shift();
                  return verdict === undefined ? new Promise(() => {}) : Promise.resolve(verdict);
                },
              },
              userId: req.userId,
              workspaceId: req.workspaceId,
            });
            feed = createSyncStateFeed(coordinator, emit);
            emit({ kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false });
            return;
          }
          if (coordinator === undefined || feed === undefined) return;
          if (req.kind === 'emit') {
            await coordinator.emit({
              ...req.spec,
              id: asIntentId(req.spec.id),
              entityId: asEntityId(req.spec.entityId),
            });
            emit({ kind: 'emitted', intentId: req.spec.id });
          } else if (req.kind === 'flush') await coordinator.flush();
          else if (req.kind === 'acknowledgeReject') {
            await coordinator.acknowledgeReject(asIntentId(req.intentId));
          } else if (req.kind === 'retryUnanswered') {
            coordinator.retryUnanswered(asIntentId(req.intentId));
          } else if (req.kind === 'discardUnanswered') {
            await coordinator.discardUnanswered(asIntentId(req.intentId));
          } else if (req.kind === 'subscribeSyncState' || req.kind === 'unsubscribeSyncState') {
            feed.handle(req);
          } else if (req.kind === 'wipe') {
            feed.close();
            await wipeStore({ coordinator, engine, schema: SCHEMA });
            emit({ kind: 'closed' });
          } else if (req.kind === 'dispose') {
            feed.close();
            emit({ kind: 'closed' }); // the engine is shared by every tab here, so it stays open
          }
        },
        async dispose() {
          feed?.close();
        },
      };
    };
  return { due, storeCore, verdicts };
}

let engine: PgliteEngine | undefined;
afterEach(async () => {
  await engine?.close();
  engine = undefined;
});

/** Tabs on one channel bus, lock manager and engine, each with a store handle over its runtime. */
async function tabs() {
  engine = await openEngine({ dataDir: 'memory://' });
  const shared = engine;
  const h = harness();
  const bus = createChannelBus();
  const locks = makeFakeLockManager();
  const schedule = (fn: () => void): void => fn();
  const watchdog = { startTimer: () => () => {} };
  return {
    ...h,
    async open(clientId: string) {
      const posted: string[] = [];
      const worker: WorkerLike = {
        onmessage: null,
        postMessage: (req) => {
          posted.push(req.kind);
          runtime.handleTabRequest(req);
        },
        terminate: () => {},
      };
      const runtime: MultiTabRuntime = createMultiTabRuntime({
        channel: bus.open(),
        clientId,
        createCore: h.storeCore(shared),
        dataDir: 'memory://notes',
        emitToTab: (e) => worker.onmessage?.({ data: e }),
        locks,
      });
      const store = await createStore<string>({
        dataDir: 'memory://notes',
        schedule,
        userId: 'user-a',
        watchdog,
        worker,
        workspaceId: WS,
      });
      return { posted, runtime, store };
    },
  };
}

/** The states one listener received, and the function that unsubscribes it. */
interface Watched {
  latest(): Summary | undefined;
  readonly off: () => void;
  readonly states: Array<SyncState<Note>>;
}

/** Subscribes to `store`'s sync state and keeps every state delivered. */
function watch(store: StoreHandle<string>): Watched {
  const states: Array<SyncState<Note>> = [];
  const off = store.subscribeSyncState<Note>((state) => states.push(state));
  return { latest: () => summary(states.at(-1)), off, states };
}

const listed = (pending: number, rejects: string[] = [], retrying: string[] = []): Summary => ({
  pending,
  rejects,
  retrying,
});

/**
 * Runs the coordinator's delayed re-flush, in which the server sheds the retrying write `id` again and
 * confirms another: such an attempt counts, so `id` is surfaced as unanswered.
 */
async function surface(actor: StoreHandle<string>, seen: Watched, t: Server, id: string) {
  const beside = `0${id.slice(1)}`;
  await actor.emit({ ...note(beside), entityId: beside });
  t.verdicts.push(RETRY, ACK);
  t.due.shift()?.();
  await vi.waitFor(() => expect(seen.latest()).toEqual(listed(1, [`${id}:unanswered`])));
}

/**
 * Makes a refused write, an unanswered write that is retried, and an unanswered write that is
 * discarded, through `actor`'s handle, and checks each step in what `seen` receives. `due` runs the
 * coordinator's delayed re-flush, which sends a write without any request from a tab.
 */
async function rejectRetryDiscard(actor: StoreHandle<string>, seen: Watched, t: Server) {
  await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0)));

  await actor.emit(note(W1));
  await vi.waitFor(() => expect(seen.latest()).toEqual(listed(1)));
  t.verdicts.push(REFUSE);
  actor.flush();
  await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0, [`${W1}:refused`])));
  actor.acknowledgeReject(W1);
  await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0)));

  await actor.emit(note(W2));
  t.verdicts.push(RETRY);
  actor.flush();
  await vi.waitFor(() => expect(seen.latest()).toEqual(listed(1, [], [`${W2}:1`])));
  await surface(actor, seen, t, W2);
  actor.retryUnanswered(W2);
  await vi.waitFor(() => expect(seen.latest()).toEqual(listed(1)));
  t.verdicts.push(ACK);
  actor.flush();
  await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0)));

  await actor.emit(note(W3));
  t.verdicts.push(RETRY);
  actor.flush();
  await vi.waitFor(() => expect(seen.latest()).toEqual(listed(1, [], [`${W3}:1`])));
  await surface(actor, seen, t, W3);
  actor.discardUnanswered(W3);
  await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0)));
}

describe('StoreHandle sync state', () => {
  it('lists a reject arriving, an unanswered write retried and one discarded, in a single tab', async () => {
    const t = await tabs();
    const { store } = await t.open('tab-a');
    const seen = watch(store);

    await rejectRetryDiscard(store, seen, t);

    // The refused write carries what a notice needs to describe and write it again.
    const refused = seen.states.find((state) => state.rejects[0]?.reason === 'refused');
    expect(refused?.rejects[0]).toMatchObject({
      auditLabel: 'note.title.update',
      change: { title: 'typed' },
      intentId: W1,
    });
    expect(summary(await store.syncState())).toEqual(listed(0));
  });

  it('lists the same in a follower tab, from the leader’s store core', async () => {
    const t = await tabs();
    await t.open('tab-a');
    const b = await t.open('tab-b');
    const seen = watch(b.store);

    await rejectRetryDiscard(b.store, seen, t);
    expect(summary(await b.store.syncState())).toEqual(listed(0));
  });

  it('a second listener receives the latest state at once, and one subscription serves both', async () => {
    const t = await tabs();
    const { posted, store } = await t.open('tab-a');
    const first = watch(store);
    await vi.waitFor(() => expect(first.latest()).toEqual(listed(0)));

    const second = watch(store);

    expect(second.latest()).toEqual(listed(0));
    expect(posted.filter((kind) => kind === 'subscribeSyncState')).toHaveLength(1);
  });

  it('stops delivering once unsubscribed', async () => {
    const t = await tabs();
    const { posted, store } = await t.open('tab-a');
    const seen = watch(store);
    await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0)));

    seen.off();
    expect(posted.at(-1)).toBe('unsubscribeSyncState');
    await store.emit(note(W4));
    expect(summary(await store.syncState())).toEqual(listed(1));

    expect(seen.states.map(summary)).toEqual([listed(0)]);
  });

  it('a new leader sends its own state to every subscribed tab', async () => {
    const t = await tabs();
    const a = await t.open('tab-a');
    const b = await t.open('tab-b');
    const c = await t.open('tab-c');
    const seenB = watch(b.store);
    const seenC = watch(c.store);

    // An unanswered write is held in the leader's memory only.
    await c.store.emit(note(W2));
    t.verdicts.push(RETRY);
    c.store.flush();
    await vi.waitFor(() => expect(seenC.latest()).toEqual(listed(1, [], [`${W2}:1`])));
    await surface(c.store, seenC, t, W2);
    await vi.waitFor(() => expect(seenB.latest()).toEqual(listed(1, [`${W2}:unanswered`])));

    // Tab B takes the lock and boots its own coordinator, which loads the write as queued and
    // sends it again (the server does not answer it); tab C stays a follower of B.
    await a.runtime.dispose();

    await vi.waitFor(() => expect(seenB.latest()).toEqual(listed(1)));
    await vi.waitFor(() => expect(seenC.latest()).toEqual(listed(1)));
  });

  it('settles a read and stops on destroy, and rejects reads once another tab wiped the store', async () => {
    const t = await tabs();
    await t.open('tab-a');
    const b = await t.open('tab-b');
    const c = await t.open('tab-c');
    const seen = watch(b.store);
    await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0)));

    const read = b.store.syncState();
    await b.store.destroy();

    await expect(read).rejects.toThrow('destroyed before the read was answered');
    await expect(b.store.syncState()).rejects.toThrow('called after destroy');
    const after = watch(b.store);
    expect(after.states).toEqual([]);

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const wiped = Promise.withResolvers<void>();
    c.store.onWorkerError((_, context) => {
      if (context?.['failure'] === 'store-wiped') wiped.resolve();
    });
    const d = await t.open('tab-d');
    await d.store.wipe();
    await wiped.promise;
    await expect(c.store.syncState()).rejects.toThrow('closed');
    error.mockRestore();
    expect(seen.states.map(summary)).toEqual([listed(0)]);
  });
});
