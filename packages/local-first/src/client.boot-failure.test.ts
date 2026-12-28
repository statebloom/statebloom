// A boot that rejects leaves nothing behind: the caller has no handle to close the store with, so
// `createStore` terminates the worker, and a retry in the same page can lead the store.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createStore, type StoreOptions, type WorkerLike } from './client.js';
import { createMultiTabRuntime } from './multitab/runtime.js';
import { createChannelBus, makeFakeLockManager } from './multitab/testing.js';
import type { ChannelLike, LockManagerLike } from './multitab/protocol.js';
import { createOptimisticStore } from './optimistic-store.js';
import type { StoreCore, StoreEvent } from './protocol.js';

const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false };
const FAILED: StoreEvent = { kind: 'error', message: '[store] the store core failed to boot' };

const startTimer = vi.fn(() => () => {});
const OPTIONS: Omit<StoreOptions, 'worker'> = {
  dataDir: 'memory://notes',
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a boot that rejects', () => {
  it('by an error terminates the worker once, and a later ready starts nothing', async () => {
    const { emit, terminate, worker } = silentWorker();
    const booting = createStore({ ...OPTIONS, worker });
    emit(FAILED);
    await expect(booting).rejects.toThrow('failed to boot');
    emit(FAILED);
    emit(READY); // a follower promoted after its boot was rejected
    expect(terminate).toHaveBeenCalledOnce();
    expect(startTimer).not.toHaveBeenCalled();
  });

  it('by its deadline terminates the worker once, and a later error does not do it again', async () => {
    vi.useFakeTimers();
    const { emit, terminate, worker } = silentWorker();
    const rejected = expect(createStore({ ...OPTIONS, worker })).rejects.toThrow(
      'did not report ready in time'
    );
    await vi.advanceTimersByTimeAsync(59_999);
    expect(terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    emit(FAILED);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('takes back the listeners the offline limit added to the page', async () => {
    const listening = new Set<string>();
    vi.stubGlobal('addEventListener', (type: string) => listening.add(type));
    vi.stubGlobal('removeEventListener', (type: string) => listening.delete(type));
    const { emit, worker } = silentWorker();
    const booting = createStore({ ...OPTIONS, worker });
    emit({ kind: 'access', locked: false, until: Date.now() + 60_000 });
    expect(listening.size).toBeGreaterThan(0);
    emit(FAILED);
    await expect(booting).rejects.toThrow('failed to boot');
    expect([...listening]).toEqual([]);
  });

  it('is not what an error after the boot is: the store stays open', async () => {
    const { emit, terminate, worker } = silentWorker();
    const booting = createStore({ ...OPTIONS, worker });
    emit(READY);
    const store = await booting;
    const told = vi.fn();
    store.onWorkerError(told);
    emit({ context: { failure: 'request', request: 'flush' }, kind: 'error', message: 'failed' });
    expect(told).toHaveBeenCalledOnce();
    expect(terminate).not.toHaveBeenCalled();
  });
});

describe('a worker that fails before it answers', () => {
  const SCRIPT_ERROR = { message: 'NetworkError: the script was not loaded', type: 'error' };

  it.each([
    { boot: createStore, name: 'createStore' },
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
    const booting = createStore({ ...OPTIONS, worker });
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

describe('a retry after a boot the leading store core failed', () => {
  it('leads the store and boots it', async () => {
    const bus = createChannelBus();
    const locks = makeFakeLockManager();
    const failing = (): StoreCore => ({
      dispose: async () => {},
      async handle() {
        throw new Error('disk I/O error');
      },
    });
    const working = (emit: (event: StoreEvent) => void): StoreCore => ({
      dispose: async () => {},
      async handle(req) {
        if (req.kind === 'boot') emit(READY);
      },
    });

    await expect(
      createStore({ ...OPTIONS, worker: runtimeWorker(bus, locks, failing) })
    ).rejects.toThrow('failed to boot');
    const store = await createStore({ ...OPTIONS, worker: runtimeWorker(bus, locks, working) });
    const roles: boolean[] = [];
    store.onRole((isLeader) => roles.push(isLeader));
    expect(roles).toEqual([true]);
  });
});

/** A worker that runs the multi-tab runtime. Terminating it frees its locks, as the browser does. */
function runtimeWorker(
  bus: { open(): ChannelLike },
  locks: LockManagerLike,
  createCore: (emit: (event: StoreEvent) => void) => StoreCore
): WorkerLike {
  const { promise: terminated, resolve } = Promise.withResolvers<void>();
  let isTerminated = false;
  let channel: ChannelLike | undefined;
  const worker: WorkerLike = {
    onmessage: null,
    postMessage: (req) => runtime.handleTabRequest(req),
    terminate() {
      isTerminated = true;
      channel?.close();
      resolve();
    },
  };
  const runtime = createMultiTabRuntime({
    createCore,
    emitToTab: (event) => worker.onmessage?.({ data: event }),
    locks: {
      query: () => locks.query(),
      request: (name, options, callback) =>
        locks.request(name, options, async () => {
          if (!isTerminated) await Promise.race([callback(), terminated]);
        }),
    },
    openChannel: () => (channel = bus.open()),
  });
  return worker;
}
