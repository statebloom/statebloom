// Fixed-bucket latency histograms and an aggregating trace sink. Buckets are log-linear
// (HDR-style): eight linear sub-buckets per power of two from 1/16 ms to 2^17 ms, so a percentile
// read from a bucket's upper bound is within 12.5% of the recorded value, and each histogram is a
// fixed array whatever it records. The aggregator keys histograms by boundary + op, caps the number
// of keys, and hands raw events to an optional export callback in fixed-size batches, so its memory
// is bounded by construction.

import type { TraceEvent, TraceSink } from './trace.js';

const SUB_BUCKETS = 8;
const MIN_EXPONENT = -4;
const MAX_EXPONENT = 16;

function bucketBounds(): ReadonlyArray<number> {
  const bounds = [2 ** MIN_EXPONENT];
  for (let e = MIN_EXPONENT; e <= MAX_EXPONENT; e++) {
    for (let k = 1; k <= SUB_BUCKETS; k++) bounds.push(2 ** e * (1 + k / SUB_BUCKETS));
  }
  return bounds;
}

/** Upper bounds (ms, inclusive) of every {@link LatencyHistogram} bucket, ascending. A value above
 * the last bound lands in one overflow bucket after them. */
export const LATENCY_BUCKET_BOUNDS_MS: ReadonlyArray<number> = bucketBounds();

/** A point-in-time copy of a {@link LatencyHistogram}. */
export interface HistogramSnapshot {
  readonly count: number;
  /** Per-bucket counts aligned with {@link LATENCY_BUCKET_BOUNDS_MS}, plus the overflow bucket last. */
  readonly counts: ReadonlyArray<number>;
  /** Largest recorded value; 0 when empty. */
  readonly maxMs: number;
  /** Smallest recorded value; 0 when empty. */
  readonly minMs: number;
  readonly sumMs: number;
}

/** A fixed-bucket latency histogram. See {@link createLatencyHistogram}. */
export interface LatencyHistogram {
  /** `p`-th percentile (0..100) in ms: the upper bound of the bucket holding that rank, clamped to
   * the recorded min/max. `undefined` when empty. */
  percentile: (p: number) => number | undefined;
  /** Record one duration in ms; negative and non-finite values are ignored. */
  record: (ms: number) => void;
  snapshot: () => HistogramSnapshot;
}

function bucketIndex(ms: number): number {
  let lo = 0;
  let hi = LATENCY_BUCKET_BOUNDS_MS.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((LATENCY_BUCKET_BOUNDS_MS[mid] ?? Infinity) < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface PercentileSource {
  readonly count: number;
  readonly counts: ArrayLike<number>;
  readonly maxMs: number;
  readonly minMs: number;
}

/** `p`-th percentile (0..100) of a {@link HistogramSnapshot}; see {@link LatencyHistogram.percentile}. */
export function histogramPercentile(snapshot: PercentileSource, p: number): number | undefined {
  if (snapshot.count === 0) return undefined;
  const rank = Math.max(1, Math.ceil((Math.min(100, Math.max(0, p)) / 100) * snapshot.count));
  let seen = 0;
  for (let i = 0; i < snapshot.counts.length; i++) {
    seen += snapshot.counts[i] ?? 0;
    if (seen >= rank) {
      const bound = LATENCY_BUCKET_BOUNDS_MS[i] ?? snapshot.maxMs;
      return Math.min(snapshot.maxMs, Math.max(snapshot.minMs, bound));
    }
  }
  return snapshot.maxMs;
}

/** Construct an empty {@link LatencyHistogram}. Memory is one fixed `Uint32Array`, whatever it records. */
export function createLatencyHistogram(): LatencyHistogram {
  const counts = new Uint32Array(LATENCY_BUCKET_BOUNDS_MS.length + 1);
  let count = 0;
  let sumMs = 0;
  let minMs = 0;
  let maxMs = 0;
  return {
    record: (ms) => {
      if (!(ms >= 0) || ms === Infinity) return;
      const i = bucketIndex(ms);
      counts[i] = (counts[i] ?? 0) + 1;
      minMs = count === 0 ? ms : Math.min(minMs, ms);
      maxMs = Math.max(maxMs, ms);
      count += 1;
      sumMs += ms;
    },
    percentile: (p) => histogramPercentile({ count, counts, maxMs, minMs }, p),
    snapshot: () => ({ count, counts: Array.from(counts), maxMs, minMs, sumMs }),
  };
}

/** Histograms of one boundary + op, from {@link TraceAggregator.stats}. */
export interface OpStats {
  readonly boundary: string;
  /** Error events counted for this key. */
  readonly errors: number;
  readonly op: string;
  /** `queuedMs` of the events that carried one. */
  readonly queue: HistogramSnapshot;
  /** `durationMs` (run time) of every op. */
  readonly run: HistogramSnapshot;
}

/** Options for {@link createTraceAggregator}. */
export interface TraceAggregatorOptions {
  /** Events per export batch; a full batch is handed to `export` at once. Default 100. */
  batchSize?: number;
  /** Export seam: receives buffered events, oldest first, when a batch fills or on
   * {@link TraceAggregator.flush}. Events are the redacted {@link TraceEvent}s the sink received.
   * Absent: no event is retained. */
  export?: (batch: ReadonlyArray<TraceEvent>) => void;
  /** Most distinct boundary + op keys; events of further keys are counted under the
   * `'‹other›'`/`'‹other›'` key. Default 256. */
  maxKeys?: number;
}

/** An aggregating sink: latency histograms per boundary + op and a batched export seam. A gauge
 * sample ({@link recordGauge}) is exported but is in no histogram, since it is not an op. */
export interface TraceAggregator {
  /** Drop every histogram and any unexported events. */
  clear: () => void;
  /** Hand buffered events to `export` now (no call when none are buffered). */
  flush: () => void;
  /** `p`-th percentile (0..100) for one key, of run time (default) or queue time. */
  percentile: (
    boundary: string,
    op: string,
    p: number,
    phase?: 'queue' | 'run'
  ) => number | undefined;
  /** Pass to `instrument`/`traced`/`startSpan` as their sink. */
  sink: TraceSink;
  /** One entry per key, in first-seen order. */
  stats: () => ReadonlyArray<OpStats>;
}

const OTHER = '‹other›';

interface Entry {
  boundary: string;
  errors: number;
  op: string;
  queue: LatencyHistogram;
  run: LatencyHistogram;
}

/** Construct a {@link TraceAggregator}. Memory is bounded by `maxKeys` fixed histograms plus at
 * most `batchSize` pending events. */
export function createTraceAggregator(options: TraceAggregatorOptions = {}): TraceAggregator {
  const maxKeys = options.maxKeys ?? 256;
  const batchSize = Math.max(1, options.batchSize ?? 100);
  const exportBatch = options.export;
  let entries = new Map<string, Entry>();
  let pending: TraceEvent[] = [];

  const entryFor = (boundary: string, op: string): Entry => {
    const key = `${boundary}\u0000${op}`;
    const existing = entries.get(key);
    if (existing !== undefined) return existing;
    // Past the cap, every new key shares the one overflow entry, which the cap does not count.
    const overflow = entries.size >= maxKeys;
    const overflowKey = `${OTHER}\u0000${OTHER}`;
    if (overflow) {
      const other = entries.get(overflowKey);
      if (other !== undefined) return other;
    }
    const entry: Entry = {
      boundary: overflow ? OTHER : boundary,
      op: overflow ? OTHER : op,
      errors: 0,
      run: createLatencyHistogram(),
      queue: createLatencyHistogram(),
    };
    entries.set(overflow ? overflowKey : key, entry);
    return entry;
  };

  const flush = (): void => {
    if (exportBatch === undefined || pending.length === 0) return;
    const batch = pending;
    pending = [];
    exportBatch(batch);
  };

  return {
    sink: (event) => {
      // A gauge sample is not an op: its 0 ms is not a latency.
      if (!event.ok || event.gauge === undefined) {
        const entry = entryFor(event.boundary, event.op);
        entry.run.record(event.durationMs);
        if (event.queuedMs !== undefined) entry.queue.record(event.queuedMs);
        if (!event.ok) entry.errors += 1;
      }
      if (exportBatch === undefined) return;
      pending.push(event);
      if (pending.length >= batchSize) flush();
    },
    stats: () =>
      [...entries.values()].map((e) => ({
        boundary: e.boundary,
        op: e.op,
        errors: e.errors,
        run: e.run.snapshot(),
        queue: e.queue.snapshot(),
      })),
    percentile: (boundary, op, p, phase = 'run') =>
      entries.get(`${boundary}\u0000${op}`)?.[phase].percentile(p),
    flush,
    clear: () => {
      entries = new Map();
      pending = [];
    },
  };
}
