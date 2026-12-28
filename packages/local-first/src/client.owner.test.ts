// The store handle's side of "one store belongs to one user": the boot names the user, a refused
// boot rejects with `StoreOwnerError` (told apart from every other boot failure by its class and
// `failure`), and `wipe()` posts a `wipe`, waits for the worker's `closed`, terminates it and removes
// the data directory. Node has no IndexedDB, so the removal of an `idb://` directory fails here.
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import { createStore, type WorkerLike } from './client.js';
import type { StoreEvent, TabRequest } from './protocol.js';
import { SchemaDowngradeError } from './schema-downgrade.js';
import { StoreOwnerError, StoreWorkspaceError } from './store-owner.js';
import { ClientSchemaError } from './client-schema-error.js';
import { WasmBlockedError, WasmDownloadError } from './wasm-blocked.js';

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false };

/** A worker that answers each request with the events `reply` returns for it. */
function makeWorker(reply: (req: TabRequest) => StoreEvent[]) {
  const posted: TabRequest[] = [];
  const terminate = vi.fn();
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(req) {
      posted.push(req);
      for (const event of reply(req)) worker.onmessage?.({ data: event });
    },
    terminate,
  };
  const emit = (event: StoreEvent) => worker.onmessage?.({ data: event });
  return { emit, posted, terminate, worker };
}

const boot = (worker: WorkerLike, dataDir = 'memory://notes') =>
  createStore({
    dataDir,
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

  it('rejects a boot of another workspace with StoreWorkspaceError', async () => {
    const { failure, message } = new StoreWorkspaceError();
    expect(failure).toBe('store-workspace');
    const refused = makeWorker(() => [{ kind: 'error', message, context: { failure } }]);
    await expect(boot(refused.worker)).rejects.toBeInstanceOf(StoreWorkspaceError);
  });

  it('rejects a boot refused for a newer schema version with SchemaDowngradeError', async () => {
    const refused = makeWorker(() => [
      {
        kind: 'error',
        message: new SchemaDowngradeError().message,
        context: { failure: 'schema-downgrade' },
      },
    ]);
    await expect(boot(refused.worker)).rejects.toBeInstanceOf(SchemaDowngradeError);
  });

  it('rejects a boot whose worker may not run WebAssembly with WasmBlockedError', async () => {
    const blocked = makeWorker(() => [
      {
        kind: 'error',
        message: new WasmBlockedError().message,
        context: { failure: 'wasm-blocked' },
      },
    ]);
    await expect(boot(blocked.worker)).rejects.toBeInstanceOf(WasmBlockedError);
  });

  it('rejects a boot whose worker could not load pglite.wasm with WasmDownloadError', async () => {
    const { failure, message } = new WasmDownloadError();
    const failed = makeWorker(() => [{ kind: 'error', message, context: { failure } }]);
    const error: unknown = await boot(failed.worker).catch((e) => e);
    expect(error).toBeInstanceOf(WasmDownloadError);
    expect(error).toMatchObject({ message: expect.stringContaining('pglite.wasm') });
  });

  it('rejects a boot whose schema has a mistake with ClientSchemaError, which says what to change', async () => {
    const message = '[store] the schema declares intents, which the library creates: remove it';
    const mistaken = makeWorker(() => [
      { kind: 'error', message, context: { failure: 'client-schema' } },
    ]);
    const error: unknown = await boot(mistaken.worker).catch((e) => e);
    expect(error).toBeInstanceOf(ClientSchemaError);
    expect(error).toMatchObject({ failure: 'client-schema', message });
  });
});

describe('createStore boot deadline', () => {
  it('rejects when no ready arrives in time, as for a follower whose leader never answers', async () => {
    const { worker } = makeWorker(() => []);
    const startTimer = vi.fn(() => () => {});
    const booting = createStore({
      bootTimeoutMs: 20,
      dataDir: 'idb://notes',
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

  it('rejects when the data directory cannot be removed, after terminating the worker', async () => {
    const { terminate, worker } = makeWorker((req) =>
      req.kind === 'boot' ? [READY] : req.kind === 'wipe' ? [{ kind: 'closed' }] : []
    );
    const store = await boot(worker, 'idb://notes');
    await expect(store.wipe()).rejects.toThrow('failed to remove the data directory');
    expect(terminate).toHaveBeenCalledOnce();

    const onDisk = await boot(worker, './notes');
    await expect(onDisk.wipe()).rejects.toThrow('the application has to remove it');
  });

  it('waits past 8 s for a wipe, so the worker lives to tell the other tabs', async () => {
    const { emit, terminate, worker } = makeWorker((req) => (req.kind === 'boot' ? [READY] : []));
    const store = await boot(worker);
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const wiping = store.wipe();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(terminate).not.toHaveBeenCalled();
    emit({ kind: 'closed' });
    await wiping;
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('leaves the removal to the multi-tab leader, which holds the lock on the directory', async () => {
    const { worker } = makeWorker((req) =>
      req.kind === 'boot'
        ? [{ kind: 'role', isLeader: true }, READY]
        : req.kind === 'wipe'
          ? [{ kind: 'closed' }]
          : []
    );
    const store = await boot(worker, 'idb://notes');
    await expect(store.wipe()).resolves.toBeUndefined();
  });
});
