// A boot that rejects leaves nothing behind: the caller has no handle to close the store with, so
// `createSyncedStore` terminates the worker.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createSyncedStore,
  type StoreOptions,
  type WatchdogOptions,
  type WorkerLike,
} from './client.js';
import { createOptimisticStore } from './optimistic-store.js';
import type { StoreEvent } from './protocol.js';

const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 } };
const FAILED: StoreEvent = { kind: 'error', message: '[store] the store core failed to boot' };

const startTimer = vi.fn(() => () => {});
const OPTIONS: Omit<StoreOptions, 'worker'> = {
  userId: 'user-1',
  watchdog: { startTimer },
  workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
};

/** A worker that answers nothing by itself. */
function silentWorker() {
  const terminate = vi.fn();
  const worker: WorkerLike = { onmessage: null, postMessage() {}, terminate };
  return {
    emit: (event: StoreEvent) => worker.onmessage?.({ data: event }),
    terminate,
    worker,
  };
}

beforeEach(() => {
  startTimer.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a boot that rejects', () => {
  it('by an error terminates the worker once, and a later ready starts nothing', async () => {
    const { emit, terminate, worker } = silentWorker();
    const booting = createSyncedStore({ ...OPTIONS, worker });
    emit(FAILED);
    await expect(booting).rejects.toThrow('failed to boot');
    emit(FAILED);
    emit(READY);
    expect(terminate).toHaveBeenCalledOnce();
    expect(startTimer).not.toHaveBeenCalled();
  });

  it('by its deadline terminates the worker once, and a later error does not do it again', async () => {
    vi.useFakeTimers();
    const { emit, terminate, worker } = silentWorker();
    const rejected = expect(createSyncedStore({ ...OPTIONS, worker })).rejects.toThrow(
      'did not report ready in time'
    );
    await vi.advanceTimersByTimeAsync(59_999);
    expect(terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    emit(FAILED);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('is not what an error after the boot is: the store stays open', async () => {
    const { emit, terminate, worker } = silentWorker();
    const booting = createSyncedStore({ ...OPTIONS, worker });
    emit(READY);
    const store = await booting;
    const told = vi.fn();
    store.onWorkerError(told);
    emit({ context: { failure: 'request', request: 'flush' }, kind: 'error', message: 'failed' });
    expect(told).toHaveBeenCalledOnce();
    expect(terminate).not.toHaveBeenCalled();
  });
});

describe('a number the store cannot use', () => {
  const TIMERS = [Number.POSITIVE_INFINITY, Number.NaN, 0, -1, 2 ** 31];
  const watching = (watchdog: WatchdogOptions) => ({ watchdog: { startTimer, ...watchdog } });

  it.each<readonly [string, number, Partial<StoreOptions>]>([
    ...TIMERS.map((ms) => ['bootTimeoutMs', ms, { bootTimeoutMs: ms }] as const),
    ...TIMERS.map((ms) => ['watchdog.intervalMs', ms, watching({ intervalMs: ms })] as const),
    ...[Number.NaN, 0, -1, 1.5].map(
      (misses) => ['watchdog.missThreshold', misses, watching({ missThreshold: misses })] as const
    ),
  ])('is refused by its name, and ends the worker: %s %d', async (name, value, option) => {
    const { emit, terminate, worker } = silentWorker();
    const booting = createSyncedStore({ ...OPTIONS, ...option, worker });
    emit(READY);
    const error: unknown = await booting.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RangeError);
    expect(error).toHaveProperty('message', expect.stringContaining(`${name} cannot be ${value}`));
    expect(terminate).toHaveBeenCalledOnce();
    expect(startTimer).not.toHaveBeenCalled();
  });

  it('is neither the longest timer nor a missThreshold of Infinity, which never reports', async () => {
    const longest = 2 ** 31 - 1;
    const { emit, worker } = silentWorker();
    const booting = createSyncedStore({
      ...OPTIONS,
      ...watching({ intervalMs: longest, missThreshold: Number.POSITIVE_INFINITY }),
      bootTimeoutMs: longest,
      worker,
    });
    emit(READY);
    await expect(booting).resolves.toHaveProperty('emit');
    expect(startTimer).toHaveBeenCalledWith(expect.any(Function), longest);
  });
});

describe('a worker that fails before it answers', () => {
  const SCRIPT_ERROR = { message: 'NetworkError: the script was not loaded', type: 'error' };

  it.each([
    { boot: createSyncedStore, name: 'createSyncedStore' },
    {
      boot: (options: StoreOptions) => createOptimisticStore({ ...options, optimistic: [] }),
      name: 'createOptimisticStore',
    },
  ])('makes $name reject at once, with the event as the cause', async ({ boot }) => {
    vi.useFakeTimers(); // never advanced: the deadline must not be what rejects
    const { terminate, worker } = silentWorker();
    const booting = boot({ ...OPTIONS, worker });
    worker.onerror?.(SCRIPT_ERROR);
    await expect(booting).rejects.toMatchObject({
      cause: SCRIPT_ERROR,
      message: '[store] the worker failed to start',
    });
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('is heard only until the store is ready', async () => {
    const { emit, terminate, worker } = silentWorker();
    const booting = createSyncedStore({ ...OPTIONS, worker });
    emit(READY);
    await booting;
    worker.onerror?.(SCRIPT_ERROR);
    expect(terminate).not.toHaveBeenCalled();
  });

  it('takes a platform Worker, and an object without onerror, as its worker', () => {
    expectTypeOf<Worker>().toExtend<WorkerLike>();
    expectTypeOf<Omit<WorkerLike, 'onerror'>>().toExtend<WorkerLike>();
  });
});
