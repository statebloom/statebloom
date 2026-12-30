// `destroy()` twice on one handle: the worker is asked to close once, and every call settles on that one
// answer.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSyncedStore, type WorkerLike } from './client.js';
import type { StoreEvent, StoreRequest } from './protocol.js';

const CLOSED: StoreEvent = { kind: 'closed' };

/** A booted store over a worker that answers its boot and nothing else. */
async function openStore() {
  const posted: string[] = [];
  const terminate = vi.fn();
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(req: StoreRequest) {
      posted.push(req.kind);
      if (req.kind === 'boot') {
        emit({ kind: 'ready', timing: { phases: {}, totalMs: 0 } });
      }
    },
    terminate,
  };
  const emit = (event: StoreEvent): void => worker.onmessage?.({ data: event });
  const store = await createSyncedStore({
    userId: 'user-1',
    watchdog: { startTimer: () => () => {} },
    worker,
    workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
  });
  posted.length = 0;
  return { emit, posted, store, terminate };
}

// No test advances the clock, so nothing here settles by a deadline.
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('a second destroy() of one store', () => {
  it('during the first settles with it on the one closed', async () => {
    const { emit, posted, store, terminate } = await openStore();
    const both = Promise.all([store.destroy(), store.destroy()]);
    emit(CLOSED);
    await both;
    expect(posted).toEqual(['dispose']);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('after the first resolves at once and posts nothing', async () => {
    const { emit, posted, store, terminate } = await openStore();
    const closing = store.destroy();
    emit(CLOSED);
    await closing;
    posted.length = 0;
    await store.destroy();
    expect(posted).toEqual([]);
    expect(terminate).toHaveBeenCalledOnce();
  });
});
