// The page's listeners do not depend on each other: one that throws is reported, and the others are
// still told, as is whoever called the method that led to it.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSyncedStore, type WorkerLike } from './client.js';
import type { StoreEvent, StoreRequest } from './protocol.js';

const MISTAKE = new Error('a mistake in the application');
const fail = (): never => {
  throw MISTAKE;
};

/** A booted store over a silent worker, with the watchdog's timer in the test's hands. */
async function openStore() {
  const posted: StoreRequest[] = [];
  let tick = (): void => {};
  const worker: WorkerLike = {
    onmessage: null,
    postMessage: (req) => void posted.push(req),
    terminate() {},
  };
  const emit = (event: StoreEvent): void => worker.onmessage?.({ data: event });
  const booting = createSyncedStore<string>({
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
  emit({ kind: 'ready', timing: { phases: {}, totalMs: 0 } });
  return { emit, posted, store: await booting, tick: () => tick() };
}

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
});

const expectReported = (): void =>
  expect(console.error).toHaveBeenCalledWith('[store] a listener failed:', MISTAKE);

describe('a listener that is unsubscribed while a delivery is under way', () => {
  it('is not called any more: another listener ended it', async () => {
    const { emit, posted, store } = await openStore();
    let stop = (): void => {};
    store.subscribeSyncState(() => stop());
    const told = vi.fn();
    stop = store.subscribeSyncState(told);
    const asked = posted.find((req) => req.kind === 'subscribeSyncState');
    if (asked === undefined) throw new Error('no subscription was posted');
    const state = { conflicts: [], pending: 1, rejects: [], retrying: [] };
    emit({ kind: 'syncState', state, subscriptionId: asked.subscriptionId });
    expect(told).not.toHaveBeenCalled();
  });

  it('is not given the other deltas of the frame: it ended itself', async () => {
    const { emit, posted, store } = await openStore();
    const seen: string[] = [];
    const stop = store.source<object, { id: string }>('notes').subscribe({}, (delta) => {
      seen.push(delta.kind);
      stop();
    });
    const asked = posted.find((req) => req.kind === 'subscribe');
    if (asked === undefined) throw new Error('no subscription was posted');
    const { subscriptionId } = asked;
    const result = { count: 1, rows: [{ id: 'a' }], start: 0 };
    emit({ delta: { kind: 'reset', result }, kind: 'delta', subscriptionId });
    emit({ delta: { changes: [], count: 2, kind: 'patch' }, kind: 'delta', subscriptionId });
    await Promise.resolve(); // the frame, a microtask here
    expect(seen).toEqual(['reset']);
  });
});

describe('a listener that throws', () => {
  it('on the sync state leaves the next one told', async () => {
    const { emit, posted, store } = await openStore();
    store.subscribeSyncState(fail);
    const told = vi.fn();
    store.subscribeSyncState(told);
    const asked = posted.find((req) => req.kind === 'subscribeSyncState');
    if (asked === undefined) throw new Error('no subscription was posted');
    const state = { conflicts: [], pending: 1, rejects: [], retrying: [] };
    emit({ kind: 'syncState', state, subscriptionId: asked.subscriptionId });
    expect(told.mock.calls).toEqual([[state]]);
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
    emit({ context: { failure: 'projection' }, kind: 'error', message: 'failed' });
    expect(told.mock.calls).toEqual([['failed', { failure: 'projection' }]]);
    expectReported();
  });
});
