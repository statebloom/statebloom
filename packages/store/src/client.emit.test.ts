// `emit()` settles on the store core's answer for that write: `emitted` once it is stored, the
// `'request'` error naming it when it was not. Every other way the answer can no longer come
// (destroy, a worker that stopped answering) rejects it, so no caller waits
// forever. A `revokeWorkspace()` or `revokeProject()` settles the same way, on `answered`, and so does a
// `query()` or `inspect()` whose request the core rejected. Fully headless: a fake `WorkerLike` holds
// every request and the test answers it.
import { describe, expect, it } from 'vitest';
import { asProjectId, asWorkspaceId } from '@statebloom/core';
import {
  createSyncedStore,
  EmitError,
  RevokeError,
  type StoreHandle,
  type WorkerLike,
} from './client.js';
import { flushAsync } from './test/wait.js';
import type { StoreEvent, StoreRequest, WireNewIntent } from './protocol.js';

const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 } };

const spec = (id: string): WireNewIntent => ({
  id,
  entityTable: 'notes',
  entityId: 'note-1',
  change: { title: 'typed' },
  op: 'update' as const,
  expectedRevision: 1,
  auditLabel: 'note.title.update',
  createdAt: 1,
});

const rejected = (context: Record<string, unknown>, requestId?: string): StoreEvent => ({
  kind: 'error',
  message: '[store] the store core failed to handle a request',
  context: { failure: 'request', ...context },
  ...(requestId === undefined ? {} : { requestId }),
});

interface FakeWorker {
  /** Answers each `ping`; set false to silence the worker. */
  alive: boolean;
  emit: (event: StoreEvent) => void;
  requests: StoreRequest[];
  worker: WorkerLike;
}

function makeWorker(): FakeWorker {
  let onmessage: ((e: { data: StoreEvent }) => void) | null = null;
  const fake: FakeWorker = {
    alive: true,
    emit: (event) => onmessage?.({ data: event }),
    requests: [],
    worker: {
      postMessage(req: StoreRequest) {
        fake.requests.push(req);
        if (req.kind === 'boot') fake.emit(READY);
        if (req.kind === 'ping' && fake.alive) fake.emit({ kind: 'pong' });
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

async function boot(fake: FakeWorker, tick?: { run: () => void }): Promise<StoreHandle<string>> {
  return createSyncedStore<string>({
    userId: 'user-1',
    schedule: (fn) => fn(),
    watchdog: {
      missThreshold: 2,
      startTimer: (run) => {
        if (tick) tick.run = run;
        return () => {};
      },
    },
    worker: fake.worker,
    workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
  });
}

type Settlement = { error?: unknown; state: 'pending' | 'rejected' | 'resolved' };
function track(promise: Promise<unknown>): Settlement {
  const settlement: Settlement = { state: 'pending' };
  promise.then(
    () => (settlement.state = 'resolved'),
    (error: unknown) => Object.assign(settlement, { state: 'rejected', error })
  );
  return settlement;
}

describe('StoreHandle.emit', () => {
  it('resolves on the core’s emitted for its own write, and not before', async () => {
    const fake = makeWorker();
    const store = await boot(fake);
    const first = track(store.emit(spec('i1')));
    const second = track(store.emit(spec('i2')));

    fake.emit({ kind: 'emitted', intentId: 'i2' });
    await flushAsync();
    expect(first.state).toBe('pending');
    expect(second.state).toBe('resolved');

    fake.emit({ kind: 'emitted', intentId: 'i1' });
    await flushAsync();
    expect(first.state).toBe('resolved');
    expect(fake.requests.filter((r) => r.kind === 'emit')).toHaveLength(2);
  });

  it('rejects with an EmitError of fixed text when the core did not store the write', async () => {
    const fake = makeWorker();
    const store = await boot(fake);
    const failed = store.emit(spec('i1'));
    const other = track(store.emit(spec('i2')));

    fake.emit(rejected({ request: 'emit', intentId: 'i1' }));

    const error = await failed.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmitError);
    expect(error).toMatchObject({
      failure: 'not-stored',
      intentId: 'i1',
      message: '[store] the write was not stored',
    });
    expect(other.state).toBe('pending');
  });

  it('settles every pending emit on dispose: one stored before the close resolves, the others reject', async () => {
    const fake = makeWorker();
    const store = await boot(fake);
    const stored = track(store.emit(spec('i1')));
    const unanswered = track(store.emit(spec('i2')));
    fake.worker.postMessage = (req) => {
      if (req.kind !== 'dispose') return;
      fake.emit({ kind: 'emitted', intentId: 'i1' });
      fake.emit({ kind: 'closed' });
    };

    await store.dispose();
    await flushAsync();

    expect(stored.state).toBe('resolved');
    expect(unanswered).toMatchObject({ state: 'rejected', error: { failure: 'closed' } });
    await expect(store.emit(spec('i3'))).rejects.toMatchObject({ failure: 'closed' });
  });

  it('rejects a pending emit as unresponsive once the watchdog reports the worker gone', async () => {
    const fake = makeWorker();
    const tick = { run: () => {} };
    const store = await boot(fake, tick);
    const pending = track(store.emit(spec('i1')));

    fake.alive = false;
    tick.run(); // ping
    tick.run(); // miss 1
    tick.run(); // miss 2: the threshold
    await flushAsync();

    expect(pending).toMatchObject({ state: 'rejected', error: { failure: 'unresponsive' } });
  });
});

describe('StoreHandle.emit made again after the worker did not answer', () => {
  it('waits for its own answer when the first request turns out to have failed', async () => {
    const fake = makeWorker();
    const tick = { run: () => {} };
    const store = await boot(fake, tick);
    const first = track(store.emit(spec('i1')));
    fake.alive = false;
    for (let n = 0; n < 3; n += 1) tick.run();
    await flushAsync();
    expect(first).toMatchObject({ error: { failure: 'unresponsive' } });

    const again = track(store.emit(spec('i1')));
    const [failed, stored] = fake.requests.filter((r) => r.kind === 'emit');
    fake.emit(rejected({ request: 'emit', intentId: 'i1' }, failed?.requestId));
    await flushAsync();
    expect(again.state).toBe('pending');

    fake.emit({ kind: 'emitted', intentId: 'i1', requestId: stored?.requestId ?? '' });
    await flushAsync();
    expect(again.state).toBe('resolved');
  });

  it('rejects when its own request failed', async () => {
    const fake = makeWorker();
    const store = await boot(fake);
    const failing = track(store.emit(spec('i1')));
    const [request] = fake.requests.filter((r) => r.kind === 'emit');
    fake.emit(rejected({ request: 'emit', intentId: 'i1' }, request?.requestId));
    await flushAsync();
    expect(failing).toMatchObject({ error: { failure: 'not-stored' }, state: 'rejected' });
  });
});

describe('StoreHandle.revokeWorkspace and revokeProject', () => {
  const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
  const PROJECT = asProjectId('33333333-3333-4333-8333-333333333333');
  const revocations = (fake: FakeWorker) =>
    fake.requests.flatMap((r) =>
      r.kind === 'revokeWorkspace' || r.kind === 'revokeProject' ? [r] : []
    );

  it('settle each on the answer to its own request', async () => {
    const fake = makeWorker();
    const store = await boot(fake);
    const failing = store.revokeWorkspace(WS);
    const project = track(store.revokeProject(PROJECT));
    const again = track(store.revokeWorkspace(WS));
    const [first, second, third] = revocations(fake);
    expect([first, second, third]).toMatchObject([
      { kind: 'revokeWorkspace', scope: { workspaceId: WS } },
      { kind: 'revokeProject', scope: { projectId: PROJECT } },
      { kind: 'revokeWorkspace', scope: { workspaceId: WS } },
    ]);

    fake.emit(rejected({ request: 'revokeWorkspace' }, first?.requestId));
    const error = await failing.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RevokeError);
    expect(error).toMatchObject({
      failure: 'not-deleted',
      message: '[store] the revocation failed: the data is still in the store',
    });
    expect(project.state).toBe('pending');
    fake.emit({ kind: 'answered', requestId: second?.requestId ?? '' });
    await flushAsync();
    expect(project.state).toBe('resolved');
    expect(again.state).toBe('pending');
    fake.emit({ kind: 'answered', requestId: third?.requestId ?? '' });
    await flushAsync();
    expect(again.state).toBe('resolved');
  });

  it('reject when the store closes first', async () => {
    const fake = makeWorker();
    const store = await boot(fake);
    const answered = track(store.revokeProject(PROJECT));
    const unanswered = track(store.revokeWorkspace(WS));
    const id = revocations(fake).at(-2)?.requestId ?? '';
    fake.worker.postMessage = (req) => {
      if (req.kind !== 'dispose') return;
      fake.emit({ kind: 'answered', requestId: id });
      fake.emit({ kind: 'closed' });
    };
    await store.dispose();
    await flushAsync();
    expect(answered.state).toBe('resolved');
    expect(unanswered).toMatchObject({ state: 'rejected', error: { failure: 'closed' } });
    await expect(store.revokeProject(PROJECT)).rejects.toMatchObject({ failure: 'closed' });
  });
});

describe('reads whose request the core rejected', () => {
  it('a query rejects on the rejection of its own subscribe, and unsubscribes it', async () => {
    const fake = makeWorker();
    const store = await boot(fake);
    const notes = store.source('notes');
    const failing = track(notes.query({}));
    const other = track(notes.query({}));
    const [first] = fake.requests.filter((r) => r.kind === 'subscribe');

    fake.emit(rejected({ request: 'subscribe', subscriptionId: first?.subscriptionId }));
    await flushAsync();

    expect(failing).toMatchObject({
      state: 'rejected',
      error: { message: '[store] the store core failed to answer the read' },
    });
    expect(other.state).toBe('pending');
    expect(fake.requests.at(-1)).toMatchObject({
      kind: 'unsubscribe',
      subscriptionId: first?.subscriptionId,
    });
  });

  it('an inspect rejects on the rejection of the inspect request', async () => {
    const fake = makeWorker();
    const store = await boot(fake);
    const inspected = store.inspect();

    fake.emit(rejected({ request: 'inspect' }));

    await expect(inspected).rejects.toThrow('[store] the store core failed to inspect');
  });

  it('an inspect takes the snapshot that names it, and the oldest waiting one takes an unnamed', async () => {
    const fake = makeWorker();
    const store = await boot(fake);
    const snapshot = (id: string) => ({
      conflicts: [],
      intents: [
        {
          auditLabel: 'a.b',
          change: null as never,
          entityId: id,
          id,
          status: 'queued',
          createdAt: 1,
        },
      ],
      subscriptions: [],
      traces: [],
    });
    const calls = [store.inspect(), store.inspect(), store.inspect()];
    const [, second] = fake.requests.filter((r) => r.kind === 'inspect');

    fake.emit({
      kind: 'inspection',
      requestId: second?.requestId ?? '',
      snapshot: snapshot('second'),
    });
    fake.emit({ kind: 'inspection', snapshot: snapshot('first') });
    fake.emit({ kind: 'inspection', snapshot: snapshot('third') });

    const inspected = await Promise.all(calls);
    expect(inspected.map((it) => it.intents[0]?.id)).toEqual(['first', 'second', 'third']);
  });
});
