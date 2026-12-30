// Bus-level unit tests for the persistence/severity behavior of the framework-free toast pub/sub
// (`toast.ts`). Element-level (rendering, timers, announce() routing) behavior is covered by
// `toaster.persistence.test.ts`; this file only exercises the bus contract itself: no DOM,
// no jsdom environment needed.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { subscribeToastRetractions, subscribeToasts, toast } from './toast.js';

// Toasts emitted with no subscriber are buffered; hand them to a throwaway subscriber so one
// test's leftovers never reach the next test's listener.
afterEach(() => {
  vi.useRealTimers();
  subscribeToasts(() => undefined)();
});

describe('toast bus — persistence and severity', () => {
  it('toast.error/toast.success return the emitted id', () => {
    const idA = toast.error('a');
    const idB = toast.success('b');
    expect(typeof idA).toBe('number');
    expect(typeof idB).toBe('number');
    expect(idB).toBeGreaterThan(idA);
  });

  it('plain toast.error/toast.success stay non-persistent by default (additive, no behavior change)', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToasts(listener);
    toast.error('plain error');
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ message: 'plain error' }));
    const [emitted] = listener.mock.calls[0] as [{ persistent?: boolean }];
    expect(emitted.persistent).toBeUndefined();
    expect('persistent' in emitted).toBe(false);
    unsubscribe();
  });

  it('toast.error({ persistent: true }) emits a toast carrying persistent: true', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToasts(listener);
    toast.error('durable failure', { persistent: true });
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'durable failure', persistent: true, type: 'error' })
    );
    unsubscribe();
  });

  it('toast.critical() is sugar for an error toast with persistent: true', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToasts(listener);
    toast.critical('critical failure');
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'critical failure', persistent: true, type: 'error' })
    );
    unsubscribe();
  });

  it('toast.critical() preserves other options (e.g. action) alongside persistent: true', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToasts(listener);
    const onClick = vi.fn();
    toast.critical('critical with action', { action: { label: 'Retry', onClick } });
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        action: { label: 'Retry', onClick },
        persistent: true,
      })
    );
    unsubscribe();
  });

  it('toast.retract(id) notifies subscribeToastRetractions listeners with that id', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToastRetractions(listener);
    const id = toast.critical('will resolve');
    toast.retract(id);
    expect(listener).toHaveBeenCalledWith(id);
    unsubscribe();
  });

  it('subscribeToastRetractions unsubscribe stops further notifications', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToastRetractions(listener);
    unsubscribe();
    toast.retract(999);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('toast bus — emitted while no toaster is subscribed', () => {
  it('flushes toasts emitted with no subscriber, in order, to the first subscriber only', () => {
    const idA = toast.error('first');
    const idB = toast.critical('second');
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = subscribeToasts(first);
    const offSecond = subscribeToasts(second);
    expect(first.mock.calls.map(([t]) => (t as { id: number }).id)).toEqual([idA, idB]);
    expect(first.mock.calls[1]?.[0]).toEqual(expect.objectContaining({ persistent: true }));
    expect(second).not.toHaveBeenCalled();
    offFirst();
    offSecond();
    const late = vi.fn();
    subscribeToasts(late)();
    expect(late).not.toHaveBeenCalled(); // delivered once, not replayed
  });

  it('retracting a still-buffered toast removes it', () => {
    const id = toast.error('resolved before a toaster mounted');
    toast.retract(id);
    const listener = vi.fn();
    subscribeToasts(listener)();
    expect(listener).not.toHaveBeenCalled();
  });

  it('the buffer is bounded by size (oldest dropped first)', () => {
    const ids = Array.from({ length: 25 }, (_, i) => toast.error(`n${i}`));
    const listener = vi.fn();
    subscribeToasts(listener)();
    const delivered = listener.mock.calls.map(([t]) => (t as { id: number }).id);
    expect(delivered).toEqual(ids.slice(-20));
  });

  it('the buffer is bounded by age (stale toasts are discarded)', () => {
    vi.useFakeTimers();
    toast.error('stale');
    vi.advanceTimersByTime(30_001);
    const fresh = toast.error('fresh');
    const listener = vi.fn();
    subscribeToasts(listener)();
    expect(listener.mock.calls.map(([t]) => (t as { id: number }).id)).toEqual([fresh]);
  });

  it('a stale buffered toast is discarded at flush time too', () => {
    vi.useFakeTimers();
    toast.error('stale');
    vi.advanceTimersByTime(30_001);
    const listener = vi.fn();
    subscribeToasts(listener)();
    expect(listener).not.toHaveBeenCalled();
  });
});
