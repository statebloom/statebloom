import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPropagationMeter } from './signal-propagation-meter.js';
import {
  batch,
  computed,
  effect,
  getPropagationStats,
  resetPropagationStats,
  signal,
  subscribePropagationStats,
  type Dispose,
  type PropagationStats,
} from './signals.js';

const disposers: Dispose[] = [];
const nextTurn = (): Promise<void> => Promise.resolve();

beforeEach(() => resetPropagationStats());
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  resetPropagationStats();
});

function stats(): PropagationStats {
  const current = getPropagationStats();
  if (current === undefined) throw new Error('propagation stats are measured in development');
  return current;
}

describe('propagation stats over a synthetic heavy graph', () => {
  // 1 source, 200 `a` computeds reading it, 200 `b` computeds each reading one `a`, and one effect
  // reading every `b`: a write recomputes all 400 once, in one flush that runs the one effect.
  function buildHeavyGraph(work: () => void = () => {}) {
    const source = signal(0, { name: 'source' });
    const mids = Array.from({ length: 200 }, (_, i) =>
      computed(() => {
        work();
        return source() + i;
      })
    );
    const leaves = mids.map((mid) => computed(() => mid() * 2));
    let sum = 0;
    disposers.push(
      effect(() => {
        sum = 0;
        for (const leaf of leaves) sum += leaf();
      })
    );
    return { source, sum: () => sum };
  }

  it('reports computeds recomputed, effects run and flushes for one write', async () => {
    const graph = buildHeavyGraph();
    await nextTurn();
    resetPropagationStats();

    graph.source.set(1);
    // A turn is still open: it closes at the next microtask checkpoint.
    expect(stats().last).toBeUndefined();
    await nextTurn();

    expect(stats().last).toMatchObject({ computeds: 400, effects: 1, flushes: 1 });
    expect(stats().turns).toBe(1);
    expect(graph.sum()).toBe(2 * (200 * 1 + (199 * 200) / 2));
  });

  it('reports time inside the runtime that covers the work, counted once', async () => {
    // The runtime's meter reads `performance.now()`; only the work of the computeds moves it here.
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const graph = buildHeavyGraph(() => (now += 2));
      await nextTurn();
      resetPropagationStats();

      graph.source.set(1);
      await nextTurn();
    } finally {
      clock.mockRestore();
    }

    const last = stats().last;
    // 200 `a` computeds take 2ms each inside the flush, and the `b` computeds nest around them: only
    // the outermost span counts.
    expect(last?.ms).toBe(200 * 2);
    expect(stats().worst).toEqual(last);
    expect(stats().total.computeds).toBe(400);
  });

  it('separates turns', async () => {
    const graph = buildHeavyGraph();
    await nextTurn();
    resetPropagationStats();

    graph.source.set(1);
    await nextTurn();
    const small = signal(0);
    disposers.push(effect(() => void small()));
    await nextTurn();
    resetPropagationStats();

    graph.source.set(2);
    await nextTurn();
    small.set(1);
    await nextTurn();

    expect(stats().turns).toBe(2);
    expect(stats().last).toMatchObject({ computeds: 0, effects: 1, flushes: 1 });
    expect(stats().total).toMatchObject({ computeds: 400, effects: 2, flushes: 2 });
  });

  it('counts a batch of writes as one flush', async () => {
    const graph = buildHeavyGraph();
    await nextTurn();
    resetPropagationStats();

    batch(() => {
      graph.source.set(1);
      graph.source.set(2);
      graph.source.set(3);
    });
    await nextTurn();

    expect(stats().last).toMatchObject({ computeds: 400, effects: 1, flushes: 1 });
  });

  it('notifies subscribers when a turn closes, not mid-propagation', async () => {
    const graph = buildHeavyGraph();
    await nextTurn();
    const seen: Array<number | undefined> = [];
    const off = subscribePropagationStats((s) => seen.push(s.last?.computeds));

    graph.source.set(1);
    expect(seen).toEqual([]);
    await nextTurn();
    expect(seen).toEqual([400]);

    off();
    graph.source.set(2);
    await nextTurn();
    expect(seen).toEqual([400]);
  });
});

describe('createPropagationMeter', () => {
  function fakeClock() {
    let t = 0;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  }

  it('times the outermost span only, through nested computeds and a flush', async () => {
    const clock = fakeClock();
    const meter = createPropagationMeter(clock.now);

    meter.measureFlush((effects) => {
      effects(2);
      clock.advance(1);
      meter.measureCompute(() => {
        clock.advance(2);
        meter.measureCompute(() => clock.advance(3));
      });
    });
    await nextTurn();

    expect(meter.stats().last).toEqual({ computeds: 2, effects: 2, flushes: 1, ms: 6 });
  });

  it('keeps the slowest turn as the worst one', async () => {
    const clock = fakeClock();
    const meter = createPropagationMeter(clock.now);

    meter.measureCompute(() => clock.advance(9));
    await nextTurn();
    meter.measureCompute(() => clock.advance(2));
    await nextTurn();

    expect(meter.stats().last).toMatchObject({ ms: 2 });
    expect(meter.stats().worst).toMatchObject({ ms: 9 });
    expect(meter.stats().total).toMatchObject({ computeds: 2, ms: 11 });
    expect(meter.stats().turns).toBe(2);
  });

  it('a computed that throws still closes its span', async () => {
    const clock = fakeClock();
    const meter = createPropagationMeter(clock.now);

    expect(() =>
      meter.measureCompute(() => {
        clock.advance(4);
        throw new Error('boom');
      })
    ).toThrow('boom');
    meter.measureCompute(() => clock.advance(1));
    await nextTurn();

    expect(meter.stats().last).toEqual({ computeds: 2, effects: 0, flushes: 0, ms: 5 });
  });

  it('a reset drops the turn it interrupts', async () => {
    const clock = fakeClock();
    const meter = createPropagationMeter(clock.now);

    meter.measureCompute(() => clock.advance(1));
    meter.reset();
    await nextTurn();

    expect(meter.stats()).toMatchObject({ turns: 0, last: undefined, worst: undefined });
  });
});
