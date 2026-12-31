import { describe, expect, it, vi } from 'vitest';
import type { InspectionSnapshot } from '@statebloom/store';
import { StoreHandle } from '@statebloom/store';
import { createInspectionStore } from './create-inspection-store.js';

const SNAP: InspectionSnapshot = { intents: [], conflicts: [], subscriptions: [], traces: [] };

function fakeStore() {
  const inspect = vi.fn(async () => SNAP);
  const handle = { inspect } as unknown as StoreHandle;
  return { handle, inspect };
}

describe('createInspectionStore', () => {
  it('polls on subscribe and caches the snapshot', async () => {
    const { handle, inspect } = fakeStore();
    const scheduled: Array<() => void> = [];
    const store = createInspectionStore(handle, {
      schedule: (fn) => {
        scheduled.push(fn);
        return 1;
      },
      cancel: () => {},
    });
    const listener = vi.fn();
    store.subscribe(listener);
    await Promise.resolve();
    await Promise.resolve();
    expect(inspect).toHaveBeenCalledTimes(1); // immediate first pull
    expect(store.getSnapshot()).toBe(SNAP);
    expect(listener).toHaveBeenCalled();

    scheduled[0]?.(); // simulate a timer tick
    await Promise.resolve();
    await Promise.resolve();
    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it('cancels the timer when the last listener leaves', () => {
    const { handle } = fakeStore();
    const cancel = vi.fn();
    const store = createInspectionStore(handle, { schedule: () => 7, cancel });
    const off = store.subscribe(() => {});
    off();
    expect(cancel).toHaveBeenCalledWith(7);
  });

  it('a rejecting inspect() raises no unhandled rejection and is exposed via getError', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const boom = new Error('worker terminated');
      const handle = { inspect: () => Promise.reject(boom) } as unknown as StoreHandle;
      const store = createInspectionStore(handle, { schedule: () => 1, cancel: () => {} });
      const off = store.subscribe(() => {});
      await new Promise((resolve) => setTimeout(resolve, 20));
      off();
      expect(store.getError()).toBe(boom);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    expect(unhandled).toEqual([]);
  });

  it('after a rejection the next tick still polls, inFlight is cleared, and the error clears on success', async () => {
    const inspect = vi
      .fn<() => Promise<InspectionSnapshot>>()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue(SNAP);
    const scheduled: Array<() => void> = [];
    const store = createInspectionStore({ inspect } as unknown as StoreHandle, {
      schedule: (fn) => {
        scheduled.push(fn);
        return 1;
      },
      cancel: () => {},
    });
    store.subscribe(() => {});
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(store.getError()).toBeInstanceOf(Error);
    scheduled[0]?.();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(inspect).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot()).toBe(SNAP);
    expect(store.getError()).toBeNull();
  });
});

describe('the poll interval', () => {
  const store = fakeStore().handle;

  it.each([Infinity, Number.NaN, 0, -1, 2 ** 31])('refuses %s', (intervalMs) => {
    expect(() => createInspectionStore(store, { intervalMs })).toThrow(RangeError);
  });

  it('takes the longest a timer holds', () => {
    expect(() => createInspectionStore(store, { intervalMs: 2 ** 31 - 1 })).not.toThrow();
  });
});
