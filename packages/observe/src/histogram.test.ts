import { describe, expect, it } from 'vitest';
import {
  LATENCY_BUCKET_BOUNDS_MS,
  createLatencyHistogram,
  createTraceAggregator,
} from './histogram.js';
import { redact } from './redact.js';
import {
  decodeTraceContext,
  encodeTraceContext,
  recordGauge,
  sampleTrace,
  traced,
  type TraceEvent,
} from './trace.js';

function event(boundary: string, op: string, durationMs: number, queuedMs?: number): TraceEvent {
  return {
    boundary,
    op,
    params: redact({}),
    t: 0,
    durationMs,
    ok: true,
    traceId: 'T',
    spanId: 'S',
    ...(queuedMs === undefined ? {} : { queuedMs }),
  };
}

describe('createLatencyHistogram', () => {
  it('reads percentiles within the bucket resolution', () => {
    const h = createLatencyHistogram();
    for (let ms = 1; ms <= 1000; ms++) h.record(ms);
    const p50 = h.percentile(50) ?? 0;
    const p99 = h.percentile(99) ?? 0;
    expect(p50).toBeGreaterThanOrEqual(500);
    expect(p50).toBeLessThanOrEqual(500 * 1.125);
    expect(p99).toBeGreaterThanOrEqual(990);
    expect(p99).toBeLessThanOrEqual(1000);
    expect(h.percentile(100)).toBe(1000);
  });

  it('returns undefined when empty and ignores negative and non-finite values', () => {
    const h = createLatencyHistogram();
    h.record(-1);
    h.record(Number.NaN);
    h.record(Infinity);
    expect(h.percentile(50)).toBeUndefined();
    expect(h.snapshot().count).toBe(0);
  });

  it('holds a value past the last bucket in the overflow bucket at a fixed size', () => {
    const h = createLatencyHistogram();
    const huge = (LATENCY_BUCKET_BOUNDS_MS.at(-1) ?? 0) * 4;
    h.record(huge);
    h.record(0);
    expect(h.percentile(99)).toBe(huge);
    expect(h.percentile(1)).toBe(LATENCY_BUCKET_BOUNDS_MS[0]);
    expect(h.snapshot().counts).toHaveLength(LATENCY_BUCKET_BOUNDS_MS.length + 1);
  });
});

describe('createTraceAggregator', () => {
  it('gives p50/p99 per boundary + op, run and queue time separately', () => {
    const agg = createTraceAggregator();
    for (let i = 1; i <= 100; i++) {
      agg.sink(event('store', 'emit', i, 200 + i));
      agg.sink(event('projection', 'query', 1000 + i));
    }
    const emitP50 = agg.percentile('store', 'emit', 50) ?? 0;
    expect(emitP50).toBeGreaterThanOrEqual(50);
    expect(emitP50).toBeLessThanOrEqual(50 * 1.125);
    const queueP99 = agg.percentile('store', 'emit', 99, 'queue') ?? 0;
    expect(queueP99).toBeGreaterThanOrEqual(299);
    expect(queueP99).toBeLessThanOrEqual(300);
    expect(agg.percentile('projection', 'query', 50)).toBeGreaterThanOrEqual(1050);
    expect(agg.percentile('projection', 'query', 50, 'queue')).toBeUndefined();
    expect(agg.percentile('sync', 'apply', 50)).toBeUndefined();
  });

  it('counts error events per key', () => {
    const agg = createTraceAggregator();
    agg.sink({ ...event('sync', 'apply', 1), ok: false, error: { kind: 'query', message: 'x' } });
    agg.sink(event('sync', 'apply', 1));
    expect(agg.stats()).toMatchObject([{ boundary: 'sync', op: 'apply', errors: 1 }]);
  });

  it('caps distinct keys, folding further keys into one overflow key', () => {
    const agg = createTraceAggregator({ maxKeys: 3 });
    for (let i = 0; i < 50; i++) agg.sink(event('b', `op${i}`, 1));
    const stats = agg.stats();
    expect(stats).toHaveLength(4);
    expect(stats.at(-1)).toMatchObject({ boundary: '‹other›', op: '‹other›' });
    expect(stats.at(-1)?.run.count).toBe(47);
  });

  it('exports redacted events in batches of at most batchSize and on flush', async () => {
    const batches: Array<ReadonlyArray<TraceEvent>> = [];
    const agg = createTraceAggregator({ batchSize: 2, export: (b) => batches.push(b) });
    for (let i = 0; i < 3; i++) {
      await traced('store', 'emit', { title: 'Ada Lovelace' }, agg.sink, async () => i, {
        enabled: true,
      });
    }
    expect(batches.map((b) => b.length)).toEqual([2]);
    agg.flush();
    agg.flush();
    expect(batches.map((b) => b.length)).toEqual([2, 1]);
    expect(JSON.stringify(batches)).not.toContain('Ada Lovelace');
  });

  it('keeps gauge samples out of the histograms and still exports them', async () => {
    const batches: Array<ReadonlyArray<TraceEvent>> = [];
    const agg = createTraceAggregator({ export: (b) => batches.push(b), maxKeys: 1 });
    recordGauge('worker', 'queued', 7, agg.sink, { enabled: true });
    await traced('worker', 'query', {}, agg.sink, async () => 1, { enabled: true });
    recordGauge('worker', 'queued', 9, agg.sink, { enabled: true });
    expect(agg.stats().map((s) => [s.boundary, s.op, s.run.count])).toEqual([
      ['worker', 'query', 1],
    ]);
    expect(agg.percentile('worker', 'queued', 99)).toBeUndefined();
    agg.flush();
    expect(batches.map((b) => b.map(({ op }) => op))).toEqual([['queued', 'query', 'queued']]);
  });

  it('keeps no events when no export is configured', () => {
    const agg = createTraceAggregator({ batchSize: 1 });
    agg.sink(event('b', 'op', 1));
    agg.flush();
    agg.clear();
    expect(agg.stats()).toEqual([]);
  });
});

describe('head-based sampling', () => {
  it('decides once per trace id, the same way for the same id', () => {
    const ids = Array.from({ length: 1000 }, (_, i) => `r${i.toString(36)}`);
    const sampled = ids.filter((id) => sampleTrace(id, 0.25));
    expect(sampled.length).toBeGreaterThan(150);
    expect(sampled.length).toBeLessThan(350);
    expect(ids.filter((id) => sampleTrace(id, 0.25))).toEqual(sampled);
    expect(sampleTrace('x', 0)).toBe(false);
    expect(sampleTrace('x', 1)).toBe(true);
  });

  it('never records a partial trace, across a serialized worker hop too', async () => {
    const events: TraceEvent[] = [];
    const sink = (e: TraceEvent): void => {
      events.push(e);
    };
    let n = 0;
    const newId = (): string => `id${(n += 1)}`;
    const options = { enabled: false, sampleRate: 0.3, newId };
    for (let i = 0; i < 100; i++) {
      await traced(
        'command',
        'act',
        {},
        sink,
        async (root) => {
          await traced('store', 'emit', {}, sink, async () => {}, { ...options, parent: root });
          // A worker receives the context as a string and runs with its own options object.
          const remote = decodeTraceContext(encodeTraceContext(root));
          await traced('sync', 'apply', {}, sink, async () => {}, {
            ...options,
            ...(remote === undefined ? {} : { parent: remote }),
          });
        },
        options
      );
    }
    const byTrace = new Map<string, number>();
    for (const e of events) byTrace.set(e.traceId, (byTrace.get(e.traceId) ?? 0) + 1);
    expect(byTrace.size).toBeGreaterThan(10);
    expect(byTrace.size).toBeLessThan(60);
    expect([...byTrace.values()].every((count) => count === 3)).toBe(true);
  });
});
