import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTraceAggregator } from './histogram.js';
import { instrument, recordGauge, traced } from './trace.js';

const broken = new Error('sink broke');
const sink = (): void => {
  throw broken;
};
const options = { enabled: true };

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The errors the microtasks rethrow: what the platform reports as uncaught. */
function captureRethrown(): () => unknown[] {
  const queue = vi.fn<(task: () => void) => void>();
  vi.stubGlobal('queueMicrotask', queue);
  return () =>
    queue.mock.calls.map(([task]) => {
      try {
        task();
        return 'nothing thrown';
      } catch (error) {
        return error;
      }
    });
}

describe('a trace sink that throws', () => {
  it('leaves traced() resolving with the value of fn, and is reported', async () => {
    const rethrown = captureRethrown();
    await expect(traced('b', 'op', {}, sink, async () => 'value', options)).resolves.toBe('value');
    expect(rethrown()).toEqual([broken]);
  });

  it("leaves traced() rejecting with fn's own error", async () => {
    const rethrown = captureRethrown();
    const own = new Error('write failed');
    await expect(traced('b', 'op', {}, sink, () => Promise.reject(own), options)).rejects.toBe(own);
    expect(rethrown()).toEqual([broken]);
  });

  it('leaves an instrumented query and recordGauge() working', async () => {
    const rethrown = captureRethrown();
    const source = instrument(
      'b',
      {
        query: async () => ({ rows: [], start: 0, count: 0 }),
        subscribe: () => () => {},
      },
      sink,
      options
    );
    await expect(source.query({})).resolves.toMatchObject({ count: 0 });
    expect(() => recordGauge('b', 'queue', 1, sink, options)).not.toThrow();
    expect(rethrown()).toEqual([broken, broken]);
  });

  it('includes an aggregator whose export throws on the batch that fills', async () => {
    const rethrown = captureRethrown();
    const aggregator = createTraceAggregator({ batchSize: 1, export: sink });
    await expect(traced('b', 'op', {}, aggregator.sink, async () => 1, options)).resolves.toBe(1);
    expect(rethrown()).toEqual([broken]);
  });
});
