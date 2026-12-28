// `destroy()` and `wipe()` on one handle: the worker is asked to close once, and every call settles on
// that one answer.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore, type WorkerLike } from './client.js';
import type { StoreEvent, TabRequest } from './protocol.js';

const CLOSED: StoreEvent = { kind: 'closed' };

/** A booted store over a worker that answers its boot and nothing else. */
async function openStore() {
  const posted: string[] = [];
  const terminate = vi.fn();
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(req: TabRequest) {
      posted.push(req.kind);
      if (req.kind === 'boot') {
        emit({ kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false });
      }
    },
    terminate,
  };
  const emit = (event: StoreEvent): void => worker.onmessage?.({ data: event });
  const store = await createStore({
    dataDir: 'memory://notes',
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

describe('a second shutdown of one store', () => {
  it.each(['wipe', 'destroy'] as const)(
    'destroy() after a finished %s() resolves at once and posts nothing',
    async (first) => {
      const { emit, posted, store, terminate } = await openStore();
      const closing = store[first]();
      emit(CLOSED);
      await closing;
      posted.length = 0;
      await store.destroy();
      expect(posted).toEqual([]);
      expect(terminate).toHaveBeenCalledOnce();
    }
  );

  it('destroy() during a wipe() settles with it on the one closed', async () => {
    const { emit, posted, store, terminate } = await openStore();
    const both = Promise.all([store.wipe(), store.destroy()]);
    emit(CLOSED);
    await both;
    expect(posted).toEqual(['wipe']);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('a wipe that fails still rejects when destroy() was called meanwhile', async () => {
    const { emit, store } = await openStore();
    const wiping = expect(store.wipe()).rejects.toThrow('[store] wipe failed');
    const destroying = store.destroy();
    emit({ context: { failure: 'wipe' }, kind: 'error', message: '[store] wipe failed' });
    emit(CLOSED);
    await wiping;
    await destroying;
  });

  it('two wipe() calls are one wipe', async () => {
    const { emit, posted, store, terminate } = await openStore();
    const both = Promise.all([store.wipe(), store.wipe()]);
    emit(CLOSED);
    await both;
    await store.wipe();
    expect(posted).toEqual(['wipe']);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('wipe() after destroy() rejects at once, while it closes and once it has', async () => {
    const { emit, posted, store, terminate } = await openStore();
    const destroying = store.destroy();
    await expect(store.wipe()).rejects.toThrow('wipe called after destroy');
    emit(CLOSED);
    await destroying;
    await expect(store.wipe()).rejects.toThrow('wipe called after destroy');
    expect(posted).toEqual(['dispose']);
    expect(terminate).toHaveBeenCalledOnce();
  });
});
