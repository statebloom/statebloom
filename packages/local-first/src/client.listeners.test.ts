// The page's listeners do not depend on each other: one that throws is reported, and the others are
// still told, as is whoever called the method that led to it.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore, type StoreHandle, type WorkerLike } from './client.js';
import type { StoreEvent, TabRequest } from './protocol.js';
import { StoreLockedError } from './store-locked.js';

const MISTAKE = new Error('a mistake in the application');
const fail = (): never => {
  throw MISTAKE;
};

/** A booted store over a silent worker, with the watchdog's timer in the test's hands. */
async function openStore() {
  const posted: TabRequest[] = [];
  let tick = (): void => {};
  const worker: WorkerLike = {
    onmessage: null,
    postMessage: (req) => void posted.push(req),
    terminate() {},
  };
  const emit = (event: StoreEvent): void => worker.onmessage?.({ data: event });
  const booting = createStore<string>({
    dataDir: 'memory://notes',
    userId: 'user-1',
    watchdog: {
      missThreshold: 1,
      startTimer(run) {
        tick = run;
        return () => {};
      },
    },
    worker,
    workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
  });
  emit({ kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false });
  return { emit, posted, store: await booting, tick: () => tick() };
}

const write = (store: StoreHandle<string>): Promise<void> =>
  store.emit({
    auditLabel: 'note.create',
    change: {},
    entityId: 'note-1',
    entityTable: 'notes',
    expectedRevision: 0,
    id: 'intent-1',
    ts: 1,
  });

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const expectReported = (): void =>
  expect(console.error).toHaveBeenCalledWith('[store] a listener failed:', MISTAKE);

describe('a listener that throws', () => {
  it('on the state of a store that locks leaves onLock told and emit() rejected', async () => {
    vi.useFakeTimers();
    const { emit, posted, store } = await openStore();
    emit({ kind: 'access', locked: false, until: Date.now() + 1000 });
    let isBroken = false;
    store.subscribeSyncState(() => {
      if (isBroken) fail();
    });
    const asked = posted.find((req) => req.kind === 'subscribeSyncState');
    if (asked === undefined) throw new Error('no subscription was posted');
    const { subscriptionId } = asked;
    emit({
      kind: 'syncState',
      state: { pending: 1, rejects: [], retrying: [] },
      subscriptionId,
    });
    const locked = vi.fn();
    store.onLock(locked);
    isBroken = true;

    vi.setSystemTime(Date.now() + 2000);
    await expect(write(store)).rejects.toBeInstanceOf(StoreLockedError);
    expect(locked.mock.calls).toEqual([[false], [true]]);
    expectReported();
  });

  it('on a promotion leaves the next one told', async () => {
    const { emit, store } = await openStore();
    store.onRole((isLeader) => {
      if (isLeader) fail();
    });
    const told = vi.fn();
    store.onRole(told);
    emit({ isLeader: true, kind: 'role' });
    expect(told.mock.calls).toEqual([[false], [true]]);
    expectReported();
  });

  it('on a missed pong is reported', async () => {
    const { store, tick } = await openStore();
    store.onWatchdogMiss(fail);
    const told = vi.fn();
    store.onWatchdogMiss(told);
    tick();
    tick();
    expect(told).toHaveBeenCalledOnce();
    expectReported();
  });

  it('on a worker error is reported', async () => {
    const { emit, store } = await openStore();
    store.onWorkerError(fail);
    const told = vi.fn();
    store.onWorkerError(told);
    emit({ context: { failure: 'eviction' }, kind: 'error', message: 'failed' });
    expect(told.mock.calls).toEqual([['failed', { failure: 'eviction' }]]);
    expectReported();
  });
});
