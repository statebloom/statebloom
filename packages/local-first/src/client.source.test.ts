// A one-shot `query()` on a source must not take the `setWindow` slot of the live subscription
// opened through the same source object.
import { describe, expect, it } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import { createStore, type WorkerLike } from './client.js';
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
        reply({ kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false });
      } else if (message.kind === 'subscribe') {
        reply({
          kind: 'delta',
          subscriptionId: message.subscriptionId,
          delta: { type: 'reset', result: { rows: [], count: 500, start: 0 } },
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
    const store = await createStore({
      userId: 'user-1',
      dataDir: 'memory://',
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
    const subscribes = worker.posted.filter((m) => m.kind === 'subscribe');
    const liveId = subscribes[0]?.subscriptionId;
    const queryId = subscribes[1]?.subscriptionId;
    expect(worker.posted.filter((m) => m.kind === 'setWindow')).toEqual([
      { kind: 'setWindow', subscriptionId: liveId, start: 100, end: 150 },
    ]);
    // AC2: the one-shot read unsubscribed itself.
    expect(worker.posted).toContainEqual({ kind: 'unsubscribe', subscriptionId: queryId });
  });
});

describe('reads pending at destroy()', () => {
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
              data: { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false },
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
    createStore({
      userId: 'user-1',
      dataDir: 'x',
      worker: silentWorker(),
      workspaceId: WS,
      schedule: (f) => f(),
    });

  it('query() pending at destroy() rejects naming the cause', async () => {
    const store = await boot();
    const settled = store
      .source<object, { id: string }>('tasks')
      .query({})
      .then(
        () => 'resolved',
        (e: Error) => e.message
      );
    await store.destroy();
    await tick();
    expect(await settled).toMatch(/destroyed before the read was answered/);
  });

  it('inspect() pending at destroy() rejects naming the cause', async () => {
    const store = await boot();
    const settled = store.inspect().then(
      () => 'resolved',
      (e: Error) => e.message
    );
    await store.destroy();
    await tick();
    expect(await settled).toMatch(/destroyed before the read was answered/);
  });

  it('a read made after destroy() rejects at once', async () => {
    const store = await boot();
    await store.destroy();
    await expect(store.source<object, { id: string }>('tasks').query({})).rejects.toThrow(
      /after destroy/
    );
    await expect(store.inspect()).rejects.toThrow(/after destroy/);
  });

  it('a read answered before destroy still resolves', async () => {
    const worker = fakeWorker();
    const store = await createStore({
      userId: 'user-1',
      dataDir: 'x',
      worker,
      workspaceId: WS,
      schedule: (f) => f(),
    });
    await expect(store.source<object, { id: string }>('tasks').query({})).resolves.toMatchObject({
      count: 500,
    });
    await store.destroy();
  });
});
