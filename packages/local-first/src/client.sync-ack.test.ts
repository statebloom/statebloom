// `applyChanges` settles on the worker's `synced` ack for that batch, not on the post.
// Readiness built on it (the stream ingress marks a table ready once its snapshot's applyChanges
// resolves) must mean "applied". Fully headless: a fake `WorkerLike` holds every `sync` it receives
// and the test decides when, and how, each is acknowledged. The fake answers synchronously, so
// `flushAsync` (one zero-delay macrotask) only lets already-queued promise reactions run.
import { describe, expect, it } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import { createStore, type StoreHandle, type WorkerLike } from './client.js';
import { flushAsync } from './multitab/testing.js';
import type { StoreEvent, StoreRequest } from './protocol.js';
import type { RowChange } from './sync/sync-source.js';

// A store serves exactly one workspace; these tests boot a single fixture workspace.
const BOOT_WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');

const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false };
const ROWS: ReadonlyArray<RowChange> = [{ op: 'upsert', row: { id: 'r1' } }];

type SyncRequest = Extract<StoreRequest, { kind: 'sync' }>;
type Settlement = { state: 'pending' | 'rejected' | 'resolved' };

interface FakeWorker {
  emit: (event: StoreEvent) => void;
  /** Every `sync` the worker received, in arrival order — none is acked until the test says so. */
  syncs: SyncRequest[];
  worker: WorkerLike;
}

/** `onDispose` replaces the default teardown answer (an immediate `closed`). */
function makeWorker(opts: { onDispose?: (fake: FakeWorker) => void } = {}): FakeWorker {
  let onmessage: ((e: { data: StoreEvent }) => void) | null = null;
  const fake: FakeWorker = {
    emit: (event) => onmessage?.({ data: event }),
    syncs: [],
    worker: {
      postMessage(req: StoreRequest) {
        if (req.kind === 'boot') fake.emit(READY);
        if (req.kind === 'sync') fake.syncs.push(req);
        if (req.kind === 'dispose') {
          if (opts.onDispose) opts.onDispose(fake);
          else fake.emit({ kind: 'closed' });
        }
      },
      set onmessage(fn) {
        onmessage = fn;
      },
      get onmessage() {
        return onmessage;
      },
      terminate() {},
    },
  };
  return fake;
}

function boot(fake: FakeWorker): Promise<StoreHandle> {
  return createStore({
    userId: 'user-1',
    dataDir: 'memory://',
    schedule: (fn) => fn(),
    worker: fake.worker,
    workspaceId: BOOT_WS,
  });
}

/** Observe how a promise settles without awaiting it. */
function track(promise: Promise<void>): Settlement {
  const settlement: Settlement = { state: 'pending' };
  promise.then(
    () => (settlement.state = 'resolved'),
    () => (settlement.state = 'rejected')
  );
  return settlement;
}

// The id the client stamped on its `index`-th sync. A sync posted without one can never be acked,
// which the assertions on how applyChanges settles then report.
function requestIdOf(fake: FakeWorker, index: number): string {
  return fake.syncs[index]?.requestId ?? '(no requestId)';
}

describe('store handle applyChanges acknowledgement', () => {
  it('stays pending until the worker acks that batch, and an ack settles only its own batch', async () => {
    const fake = makeWorker();
    const store = await boot(fake);

    const tasks = track(store.applyChanges('tasks', ROWS));
    const projects = track(store.applyChanges('projects', ROWS));
    await flushAsync();

    // Both batches have been posted, but the worker has applied neither.
    expect(fake.syncs.map((s) => s.table)).toEqual(['tasks', 'projects']);
    expect([tasks.state, projects.state]).toEqual(['pending', 'pending']);

    fake.emit({ kind: 'synced', requestId: requestIdOf(fake, 1) });
    await flushAsync();
    expect([tasks.state, projects.state]).toEqual(['pending', 'resolved']);

    fake.emit({ kind: 'synced', requestId: requestIdOf(fake, 0) });
    await flushAsync();
    expect(tasks.state).toBe('resolved');
    await store.destroy();
  });

  it('rejects with the worker-reported message when applying the batch failed', async () => {
    const fake = makeWorker();
    const store = await boot(fake);

    const applying = store.applyChanges('tasks', ROWS);
    await flushAsync();
    fake.emit({
      kind: 'synced',
      requestId: requestIdOf(fake, 0),
      error: 'unknown sync table: tasks',
    });

    await expect(applying).rejects.toThrow('unknown sync table: tasks');
    await store.destroy();
  });

  it('on destroy, resolves a batch acked during the teardown handshake and rejects the rest', async () => {
    // The worker handles requests in order, so a sync queued ahead of `dispose` is applied and
    // acked before `closed`; one it never acks must not leave its caller waiting forever.
    const fake = makeWorker({
      onDispose: (f) => {
        f.emit({ kind: 'synced', requestId: requestIdOf(f, 0) });
        f.emit({ kind: 'closed' });
      },
    });
    const store = await boot(fake);

    const acked = track(store.applyChanges('tasks', ROWS));
    const unacked = track(store.applyChanges('projects', ROWS));
    await store.destroy();
    await flushAsync();

    expect([acked.state, unacked.state]).toEqual(['resolved', 'rejected']);
    // A call after teardown fails at once instead of posting to a terminated worker.
    await expect(store.applyChanges('tasks', ROWS)).rejects.toThrow();
    expect(fake.syncs).toHaveLength(2);
  });

  it('rejects pending batches when the worker reports its engine closed outside destroy', async () => {
    const fake = makeWorker();
    const store = await boot(fake);

    const applying = track(store.applyChanges('tasks', ROWS));
    await flushAsync();
    fake.emit({ kind: 'closed' });
    await flushAsync();

    expect(applying.state).toBe('rejected');
    await store.destroy();
  });
});
