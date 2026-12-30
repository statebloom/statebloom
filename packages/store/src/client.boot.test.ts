// What a boot names, and what it rejects with: each of this package's own errors is told apart from
// every other boot failure by its class and `failure`.
import { describe, expect, it, vi } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import { createSyncedStore, type WorkerLike } from './client.js';
import type { StoreEvent, StoreRequest } from './protocol.js';
import { ClientSchemaError } from './client-schema-error.js';
import { WasmBlockedError, WasmDownloadError } from './wasm-blocked.js';

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 } };

/** A worker that answers each request with the events `reply` returns for it. */
function makeWorker(reply: (req: StoreRequest) => StoreEvent[]) {
  const posted: StoreRequest[] = [];
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(req) {
      posted.push(req);
      for (const event of reply(req)) worker.onmessage?.({ data: event });
    },
    terminate() {},
  };
  return { posted, worker };
}

const boot = (worker: WorkerLike) =>
  createSyncedStore({
    userId: 'user-1',
    watchdog: { startTimer: () => () => {} },
    worker,
    workspaceId: WS,
  });

describe('the boot of createSyncedStore', () => {
  it('names the user and the workspace', async () => {
    const { posted, worker } = makeWorker((req) => (req.kind === 'boot' ? [READY] : []));
    await boot(worker);
    expect(posted[0]).toMatchObject({ kind: 'boot', userId: 'user-1', workspaceId: WS });
  });

  it('rejects a failure it does not know with a plain Error', async () => {
    const failed = makeWorker(() => [{ kind: 'error', message: 'engine failed to open' }]);
    await expect(boot(failed.worker)).rejects.toThrow('engine failed to open');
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

  it('rejects a boot whose worker could not load a file with WasmDownloadError, which names it', async () => {
    const { failure, file, message } = new WasmDownloadError('initdb.wasm');
    const failed = makeWorker(() => [{ kind: 'error', message, context: { failure, file } }]);
    const error: unknown = await boot(failed.worker).catch((e) => e);
    expect(error).toBeInstanceOf(WasmDownloadError);
    expect(error).toMatchObject({ message });
    expect(message).toContain('initdb.wasm');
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

describe('createSyncedStore boot deadline', () => {
  it('rejects when no ready arrives in time', async () => {
    const { worker } = makeWorker(() => []);
    const startTimer = vi.fn(() => () => {});
    const booting = createSyncedStore({
      bootTimeoutMs: 20,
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
