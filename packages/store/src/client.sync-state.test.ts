// `StoreHandle.subscribeSyncState` and `syncState()`: a page with the synced store reads the writes that did
// not go through and the ones being retried from the handle, in the shapes the coordinator lists
// them, so a reject notice and a sync status line need nothing else. The tests drive a store core
// over a real coordinator and PGlite engine.
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSyncedStore, type StoreHandle, type WorkerLike } from './client.js';
import { openEngine, type PgliteEngine } from './engine.js';
import { bootCoordinator } from './intent/bindings.js';
import { describeConflict } from './intent/conflict.js';
import type { SyncState, WritePathCoordinator } from './intent/coordinator.js';
import type { ServerResult } from './intent/machine.js';
import { runStoreCore } from './run-store-core.js';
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
const ACK: ServerResult<Note> = { kind: 'ack', serverRevision: 2, rebaseSiblings: false };
const REFUSE: ServerResult<Note> = { kind: 'reject' };
const RETRY: ServerResult<Note> = { kind: 'retry', retryAfterMs: 1000 };

const note = (id: string) => ({
  id,
  entityTable: 'notes',
  entityId: '5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c',
  change: { title: 'typed' },
  op: 'update' as const,
  expectedRevision: 1,
  auditLabel: 'note.title.update',
  createdAt: 1,
});

/** What a state lists, by intent id: enough to tell one state from another. */
interface Summary {
  conflicts: string[];
  pending: number;
  rejects: string[];
  retrying: string[];
}

const summary = (state: SyncState<unknown> | undefined): Summary | undefined =>
  state && {
    conflicts: state.conflicts.map((it) => `${it.intentId}:${it.serverRevision}`),
    pending: state.pending,
    rejects: state.rejects.map((reject) => `${reject.intentId}:${reject.reason}`),
    retrying: state.retrying.map((entry) => `${entry.intentId}:${entry.attempt}`),
  };

/**
 * The server and the coordinator's retry timer: `verdicts` are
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
              workspaceId: req.workspaceId,
            });
            feed = createSyncStateFeed(coordinator, emit);
            emit({ kind: 'ready', timing: { phases: {}, totalMs: 0 } });
            return;
          }
          if (coordinator === undefined || feed === undefined) return;
          if (req.kind === 'emit') {
            const { conflictIntentId, ...spec } = req.spec;
            await coordinator.emit({
              ...spec,
              id: asIntentId(spec.id),
              entityId: asEntityId(spec.entityId),
              ...(conflictIntentId !== undefined && {
                conflictIntentId: asIntentId(conflictIntentId),
              }),
            });
            emit({ kind: 'emitted', intentId: req.spec.id });
          } else if (req.kind === 'flush') await coordinator.flush();
          else if (req.kind === 'acknowledgeReject') {
            await coordinator.acknowledgeReject(asIntentId(req.intentId));
          } else if (req.kind === 'clearConflict') {
            await coordinator.clearConflict(asIntentId(req.intentId));
          } else if (req.kind === 'retryUnanswered') {
            coordinator.retryUnanswered(asIntentId(req.intentId));
          } else if (req.kind === 'discardUnanswered') {
            await coordinator.discardUnanswered(asIntentId(req.intentId));
          } else if (req.kind === 'subscribeSyncState' || req.kind === 'unsubscribeSyncState') {
            feed.handle(req);
          } else if (req.kind === 'dispose') {
            feed.close();
            emit({ kind: 'closed' });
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

/** A store handle over a store core in this process. */
async function open() {
  engine = await openEngine();
  const h = harness();
  const posted: string[] = [];
  const worker: WorkerLike = {
    onmessage: null,
    postMessage: (req) => {
      posted.push(req.kind);
      handle(req);
    },
    terminate: () => {},
  };
  const handle = runStoreCore(h.storeCore(engine), (e) => worker.onmessage?.({ data: e }));
  const store = await createSyncedStore<string>({
    schedule: (fn) => fn(),
    userId: 'user-a',
    watchdog: { startTimer: () => () => {} },
    worker,
    workspaceId: WS,
  });
  return { ...h, posted, store };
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

const listed = (
  pending: number,
  rejects: string[] = [],
  retrying: string[] = [],
  conflicts: string[] = []
): Summary => ({
  conflicts,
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
 * coordinator's delayed re-flush, which sends a write without any request from the page.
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
  it('lists a reject arriving, an unanswered write retried and one discarded', async () => {
    const t = await open();
    const { store } = t;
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

  it('lists a conflict until it is settled, and a second one of the change written again', async () => {
    const { store, verdicts } = await open();
    const seen = watch(store);
    const conflict = (title: string, serverRevision: number): ServerResult<Note> => ({
      serverRevision,
      serverValue: { title },
      kind: 'conflict',
    });
    await store.emit(note(W1));
    verdicts.push(conflict('theirs', 5));
    store.flush();
    await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0, [], [], [`${W1}:5`])));
    const [lost] = seen.states.at(-1)?.conflicts ?? [];
    if (lost === undefined) throw new Error('no conflict was listed');
    // All that keeping the change over the server's row takes.
    const { change, fields, intentId, serverRevision } = describeConflict(lost);
    expect(fields).toEqual([{ attempted: 'typed', current: 'theirs', field: 'title' }]);
    await store.emit({
      ...note(W2),
      change,
      conflictIntentId: intentId,
      expectedRevision: serverRevision,
    });
    store.clearConflict(W1);
    await vi.waitFor(() => expect(seen.latest()).toEqual(listed(1)));

    verdicts.push(conflict('theirs again', 6));
    store.flush();
    await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0, [], [], [`${W2}:6`])));
    store.clearConflict(W2);
    await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0)));
  });

  it('a second listener receives the latest state at once, and one subscription serves both', async () => {
    const { posted, store } = await open();
    const first = watch(store);
    await vi.waitFor(() => expect(first.latest()).toEqual(listed(0)));

    const second = watch(store);

    expect(second.latest()).toEqual(listed(0));
    expect(posted.filter((kind) => kind === 'subscribeSyncState')).toHaveLength(1);
  });

  it('stops delivering once unsubscribed', async () => {
    const { posted, store } = await open();
    const seen = watch(store);
    await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0)));

    seen.off();
    expect(posted.at(-1)).toBe('unsubscribeSyncState');
    await store.emit(note(W4));
    expect(summary(await store.syncState())).toEqual(listed(1));

    expect(seen.states.map(summary)).toEqual([listed(0)]);
  });

  it('settles a read and stops on destroy', async () => {
    const { store } = await open();
    const seen = watch(store);
    await vi.waitFor(() => expect(seen.latest()).toEqual(listed(0)));

    const read = store.syncState();
    await Promise.all([
      expect(read).rejects.toThrow('disposed before the read was answered'),
      store.dispose(),
    ]);
    await expect(store.syncState()).rejects.toThrow('called after dispose');
    expect(watch(store).states).toEqual([]);
    expect(seen.states.map(summary)).toEqual([listed(0)]);
  });
});
