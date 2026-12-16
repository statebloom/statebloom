// The store handle's side of "one store belongs to one user": the boot names the user, a refused
// boot rejects with `StoreOwnerError` (told apart from every other boot failure by its class and
// `failure`), and `wipe()` posts a `wipe`, waits for the worker's `closed` and terminates it.
import { describe, expect, it, vi } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import { createStore, type WorkerLike } from './client.js';
import type { StoreEvent, StoreRequest } from './protocol.js';
import { StoreOwnerError } from './store-owner.js';

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false };

/** A worker that answers each request with the events `reply` returns for it. */
function makeWorker(reply: (req: StoreRequest) => StoreEvent[]) {
  const posted: StoreRequest[] = [];
  const terminate = vi.fn();
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(req) {
      posted.push(req);
      for (const event of reply(req)) worker.onmessage?.({ data: event });
    },
    terminate,
  };
  return { posted, terminate, worker };
}

const boot = (worker: WorkerLike) =>
  createStore({
    dataDir: 'idb://notes-user-1',
    userId: 'user-1',
    watchdog: { startTimer: () => () => {} },
    worker,
    workspaceId: WS,
  });

describe('createStore and the user a store belongs to', () => {
  it('names the user in its boot', async () => {
    const { posted, worker } = makeWorker((req) => (req.kind === 'boot' ? [READY] : []));
    await boot(worker);
    expect(posted[0]).toMatchObject({ kind: 'boot', userId: 'user-1', workspaceId: WS });
  });

  it('rejects a refused boot with StoreOwnerError, and any other boot failure with a plain Error', async () => {
    const refused = makeWorker(() => [
      {
        kind: 'error',
        message: new StoreOwnerError().message,
        context: { failure: 'store-owner' },
      },
    ]);
    await expect(boot(refused.worker)).rejects.toBeInstanceOf(StoreOwnerError);

    const failed = makeWorker(() => [{ kind: 'error', message: 'engine failed to open' }]);
    const error: unknown = await boot(failed.worker).catch((e) => e);
    expect(error).not.toBeInstanceOf(StoreOwnerError);
    expect(error).toMatchObject({ message: 'engine failed to open' });
  });
});

describe('createStore boot deadline', () => {
  it('rejects when no ready arrives in time, as for a follower whose leader never answers', async () => {
    const { worker } = makeWorker(() => []);
    const startTimer = vi.fn(() => () => {});
    const booting = createStore({
      bootTimeoutMs: 20,
      dataDir: 'idb://notes-user-1',
      userId: 'user-1',
      watchdog: { startTimer },
      worker,
      workspaceId: WS,
    });
    await expect(booting).rejects.toThrow('[store] the worker did not report ready in time');
    // A ready that arrives after the deadline starts nothing: the caller was told the boot failed.
    worker.onmessage?.({ data: READY });
    expect(startTimer).not.toHaveBeenCalled();
  });
});

describe('StoreHandle.wipe', () => {
  it('posts a wipe, resolves on the closed ack and terminates the worker', async () => {
    const { posted, terminate, worker } = makeWorker((req) =>
      req.kind === 'boot' ? [READY] : req.kind === 'wipe' ? [{ kind: 'closed' }] : []
    );
    const store = await boot(worker);
    await store.wipe();
    expect(posted.map((r) => r.kind)).toContain('wipe');
    expect(terminate).toHaveBeenCalledOnce();
    await expect(store.applyChanges('notes', [])).rejects.toThrow('after destroy');
  });

  it('rejects when the worker reports the deletion failed, and still terminates it', async () => {
    const { terminate, worker } = makeWorker((req) =>
      req.kind === 'boot'
        ? [READY]
        : req.kind === 'wipe'
          ? [
              { kind: 'error', message: '[store] wipe failed', context: { failure: 'wipe' } },
              { kind: 'closed' },
            ]
          : []
    );
    const store = await boot(worker);
    await expect(store.wipe()).rejects.toThrow('[store] wipe failed');
    expect(terminate).toHaveBeenCalledOnce();
  });
});
