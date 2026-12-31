// A one-shot `query()` on a source must not take the `setWindow` slot of the live subscription
// opened through the same source object.
import { describe, expect, it } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import { createSyncedStore, type WorkerLike } from './client.js';
import type { StoreEvent, StoreRequest } from './protocol.js';

function fakeWorker(): WorkerLike & { posted: StoreRequest[] } {
  const posted: StoreRequest[] = [];
  const worker: WorkerLike & { posted: StoreRequest[] } = {
    posted,
    onmessage: null,
    postMessage(message) {
      posted.push(message);
      const reply = (data: StoreEvent) => queueMicrotask(() => worker.onmessage?.({ data }));
      if (message.kind === 'boot') {
        reply({ kind: 'ready', timing: { phases: {}, totalMs: 0 } });
      } else if (message.kind === 'subscribe') {
        reply({
          kind: 'delta',
          subscriptionId: message.subscriptionId,
          delta: { kind: 'reset', result: { rows: [], count: 500, start: 0 } },
        });
      }
    },
    terminate() {},
  };
  return worker;
}

describe('client source query vs live subscription', () => {
  it('setWindow still reaches the live subscription after a one-shot query', async () => {
    const worker = fakeWorker();
    const store = await createSyncedStore({
      userId: 'user-1',
      worker,
      workspaceId: asWorkspaceId('11111111-1111-1111-1111-111111111111'),
      schedule: (flush) => queueMicrotask(flush),
      watchdog: { startTimer: () => () => {} },
    });
    const notes = store.source<{ folder: string }, { id: string }>('notes');

    notes.subscribe({ folder: 'inbox' }, () => {});
    const result = await notes.query({ folder: 'archive' });
    expect(result.count).toBe(500); // AC2: resolves with the first reset

    notes.setWindow?.(100, 150);
    await Promise.resolve(); // the window is posted at the next frame, a microtask here
    const subscribes = worker.posted.filter((m) => m.kind === 'subscribe');
    const liveId = subscribes[0]?.subscriptionId;
    const queryId = subscribes[1]?.subscriptionId;
    expect(worker.posted.filter((m) => m.kind === 'setWindow')).toMatchObject([
      { kind: 'setWindow', subscriptionId: liveId, start: 100, end: 150 },
    ]);
    // AC2: the one-shot read unsubscribed itself.
    expect(worker.posted).toContainEqual(
      expect.objectContaining({ kind: 'unsubscribe', subscriptionId: queryId })
    );
  });
});

describe('setWindow is posted once per frame', () => {
  const WS = asWorkspaceId('11111111-1111-1111-1111-111111111111');
  const windows = (worker: { posted: StoreRequest[] }) =>
    worker.posted.filter((m) => m.kind === 'setWindow');

  it('a burst within one frame posts one setWindow, with the latest window', async () => {
    const worker = fakeWorker();
    const frames: Array<() => void> = [];
    const store = await createSyncedStore({
      userId: 'user-1',
      worker,
      workspaceId: WS,
      schedule: (flush) => frames.push(flush),
      watchdog: { startTimer: () => () => {} },
    });
    const notes = store.source<{ folder: string }, { id: string }>('notes');
    notes.subscribe({ folder: 'inbox' }, () => {});
    const liveId = worker.posted.find((m) => m.kind === 'subscribe')?.subscriptionId;

    for (let start = 0; start < 40; start += 1) notes.setWindow?.(start, start + 50);
    expect(windows(worker)).toEqual([]);
    for (const frame of frames.splice(0)) frame();
    expect(windows(worker)).toMatchObject([
      { kind: 'setWindow', subscriptionId: liveId, start: 39, end: 89 },
    ]);

    notes.setWindow?.(200, 250);
    for (const frame of frames.splice(0)) frame();
    expect(windows(worker).at(-1)).toMatchObject({
      kind: 'setWindow',
      subscriptionId: liveId,
      start: 200,
      end: 250,
    });
    expect(windows(worker)).toHaveLength(2);
  });

  it('without requestAnimationFrame, posts the latest window at the next microtask', async () => {
    expect(typeof globalThis.requestAnimationFrame).toBe('undefined');
    const worker = fakeWorker();
    const store = await createSyncedStore({
      userId: 'user-1',
      worker,
      workspaceId: WS,
      watchdog: { startTimer: () => () => {} },
    });
    const notes = store.source<{ folder: string }, { id: string }>('notes');
    notes.subscribe({ folder: 'inbox' }, () => {});

    notes.setWindow?.(0, 50);
    notes.setWindow?.(10, 60);
    expect(windows(worker)).toEqual([]);
    await Promise.resolve();
    expect(windows(worker)).toEqual([expect.objectContaining({ start: 10, end: 60 })]);
  });

  it('goes to the older of two subscriptions of a source once the newer one has ended', async () => {
    const worker = fakeWorker();
    const frames: Array<() => void> = [];
    const store = await createSyncedStore({
      userId: 'user-1',
      worker,
      workspaceId: WS,
      schedule: (flush) => frames.push(flush),
      watchdog: { startTimer: () => () => {} },
    });
    const notes = store.source<{ folder: string }, { id: string }>('notes');
    notes.subscribe({ folder: 'inbox' }, () => {});
    const endNewer = notes.subscribe({ folder: 'archive' }, () => {});
    const [older, newer] = worker.posted.flatMap((m) =>
      m.kind === 'subscribe' ? [m.subscriptionId] : []
    );

    notes.setWindow?.(0, 50);
    for (const frame of frames.splice(0)) frame();
    endNewer();
    notes.setWindow?.(10, 60);
    for (const frame of frames.splice(0)) frame();
    expect(windows(worker)).toMatchObject([
      { start: 0, subscriptionId: newer },
      { start: 10, subscriptionId: older },
    ]);
  });

  it('drops a window whose subscription closed before the frame', async () => {
    const worker = fakeWorker();
    const frames: Array<() => void> = [];
    const store = await createSyncedStore({
      userId: 'user-1',
      worker,
      workspaceId: WS,
      schedule: (flush) => frames.push(flush),
      watchdog: { startTimer: () => () => {} },
    });
    const notes = store.source<{ folder: string }, { id: string }>('notes');
    const off = notes.subscribe({ folder: 'inbox' }, () => {});

    notes.setWindow?.(0, 50);
    off();
    for (const frame of frames.splice(0)) frame();
    expect(windows(worker)).toEqual([]);
  });
});

describe('reads pending at dispose()', () => {
  const WS = asWorkspaceId('11111111-1111-1111-1111-111111111111');
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  /** A worker that boots and closes on dispose but never answers a subscribe or inspect. */
  function silentWorker(): WorkerLike {
    const worker: WorkerLike = {
      onmessage: null,
      postMessage(m) {
        if (m.kind === 'boot') {
          queueMicrotask(() =>
            worker.onmessage?.({
              data: { kind: 'ready', timing: { phases: {}, totalMs: 0 } },
            })
          );
        }
        if (m.kind === 'dispose') {
          queueMicrotask(() => worker.onmessage?.({ data: { kind: 'closed' } }));
        }
      },
      terminate() {},
    };
    return worker;
  }

  const boot = () =>
    createSyncedStore({
      userId: 'user-1',
      worker: silentWorker(),
      workspaceId: WS,
      schedule: (f) => f(),
    });

  it('query() pending at dispose() rejects naming the cause', async () => {
    const store = await boot();
    const settled = store
      .source<object, { id: string }>('tasks')
      .query({})
      .then(
        () => 'resolved',
        (e: Error) => e.message
      );
    await store.dispose();
    await tick();
    expect(await settled).toMatch(/disposed before the read was answered/);
  });

  it('inspect() pending at dispose() rejects naming the cause', async () => {
    const store = await boot();
    const settled = store.inspect().then(
      () => 'resolved',
      (e: Error) => e.message
    );
    await store.dispose();
    await tick();
    expect(await settled).toMatch(/disposed before the read was answered/);
  });

  it('a read made after dispose() rejects at once', async () => {
    const store = await boot();
    await store.dispose();
    await expect(store.source<object, { id: string }>('tasks').query({})).rejects.toThrow(
      /after dispose/
    );
    await expect(store.inspect()).rejects.toThrow(/after dispose/);
  });

  it('a read answered before destroy still resolves', async () => {
    const worker = fakeWorker();
    const store = await createSyncedStore({
      userId: 'user-1',
      worker,
      workspaceId: WS,
      schedule: (f) => f(),
    });
    await expect(store.source<object, { id: string }>('tasks').query({})).resolves.toMatchObject({
      count: 500,
    });
    await store.dispose();
  });
});
