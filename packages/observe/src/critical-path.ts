// Critical-path analysis over trace events. A span's interval is `[t - queuedMs, t + durationMs]`
// (queue wait, then run). The critical path of a trace is the chain of work that determined its
// end-to-end latency: walking back from a span's end, the child that finished last before the
// cursor is on the path, the time between that child's end and the cursor is the span's own work,
// and children that overlapped the chosen one (they ran concurrently and finished earlier) are not.
// Shrinking anything off the path cannot make the trace faster; shrinking anything on it can.
//
// Timestamps are the events' wall-clock `t` values, so spans recorded in different realms (main
// thread vs. worker) are only as aligned as those clocks; a child that pokes out of its parent
// through skew extends the parent's interval to enclose it, so its time stays on the path.

import type { TraceEvent } from './trace.js';

/** One span's contribution to a {@link CriticalPath}. */
export interface CriticalPathStep {
  event: TraceEvent;
  /** Time this span waited in a queue before running, on the path. */
  queuedMs: number;
  /** The `[from, to]` wall-clock intervals, chronological, in which this span's own run time is on
   * the path; their lengths sum to `selfMs`. Maps the step onto CPU samples by timestamp. */
  runSegments: ReadonlyArray<readonly [from: number, to: number]>;
  /** Time this span itself ran on the path, excluding on-path children and queue wait. */
  selfMs: number;
  /** `(selfMs + queuedMs) / totalMs`; 0 for a zero-length trace. */
  share: number;
}

/** The critical path of one trace. */
export interface CriticalPath {
  /** Chronological by first on-path moment. */
  steps: ReadonlyArray<CriticalPathStep>;
  /** First span start (including queue wait) to last span end. */
  totalMs: number;
  traceId: string; // parse-once-exempt: opaque telemetry correlation id, not a domain id
  /** Path time covered by no span at all (gaps between disjoint root spans). */
  untracedMs: number;
}

interface Node {
  end: number;
  event: TraceEvent;
  /** Upper bound of this span and everything under it (a skewed child can outlive its parent). */
  hi: number;
  kids: Node[];
  /** Lower bound of this span and everything under it. */
  lo: number;
  runStart: number;
  start: number;
}

interface Segment {
  from: number;
  node: Node;
  to: number;
}

function toNode(event: TraceEvent): Node {
  const start = event.t - (event.queuedMs ?? 0);
  const end = event.t + event.durationMs;
  return { event, kids: [], start, runStart: event.t, end, lo: start, hi: end };
}

// Grow every span's [lo, hi] to enclose its subtree, so skewed children are attributed to the
// path rather than clipped away. Depth is the trace's span depth.
function enclose(node: Node): void {
  for (const kid of node.kids) {
    enclose(kid);
    node.lo = Math.min(node.lo, kid.lo);
    node.hi = Math.max(node.hi, kid.hi);
  }
}

function overlap(aFrom: number, aTo: number, bFrom: number, bTo: number): number {
  return Math.max(0, Math.min(aTo, bTo) - Math.max(aFrom, bFrom));
}

// Emits, for `node` clamped to [from, to], the segments of its own time that are on the path,
// recursing into the children that are. Walking back from the end, each child that finishes
// before the cursor owns the time down to its start; a child that straddles the cursor is
// clipped to the part before it (the part after ran concurrently with the later child).
function walk(node: Node, from: number, to: number, out: Segment[]): void {
  const kids = node.kids
    .map((kid) => ({ kid, s: Math.max(kid.lo, from), e: Math.min(kid.hi, to) }))
    .filter((c) => c.e > c.s)
    .sort((a, b) => b.e - a.e);
  let cursor = to;
  for (const { kid, s, e: end } of kids) {
    const e = Math.min(end, cursor);
    if (e <= s) continue; // wholly inside time a later-finishing child already owns
    if (cursor > e) out.push({ node, from: e, to: cursor });
    walk(kid, s, e, out);
    cursor = s;
  }
  if (cursor > from) out.push({ node, from, to: cursor });
}

/**
 * Compute the critical path of `traceId` from `events` (any mix of traces; others are ignored).
 * Returns `undefined` when the trace has no events. A span whose parent is absent (evicted from a
 * ring buffer, or recorded elsewhere) is treated as a root, so a partial trace still yields a path.
 */
export function criticalPath(
  events: ReadonlyArray<TraceEvent>,
  traceId: string // parse-once-exempt: opaque telemetry correlation id, not a domain id
): CriticalPath | undefined {
  const nodes = new Map<string, Node>();
  for (const event of events) {
    if (event.traceId === traceId && !nodes.has(event.spanId)) {
      nodes.set(event.spanId, toNode(event));
    }
  }
  if (nodes.size === 0) return undefined;

  const roots: Node[] = [];
  for (const node of nodes.values()) {
    const { parentSpanId, spanId } = node.event;
    const parent =
      parentSpanId === undefined || parentSpanId === spanId ? undefined : nodes.get(parentSpanId);
    (parent?.kids ?? roots).push(node);
  }

  let first = Infinity;
  let last = -Infinity;
  for (const root of roots) {
    enclose(root);
    first = Math.min(first, root.lo);
    last = Math.max(last, root.hi);
  }

  // Virtual root spanning the whole trace: its own segments are time no span accounts for.
  const virtual: Node = {
    event: undefined as never,
    kids: roots,
    start: first,
    runStart: first,
    end: last,
    lo: first,
    hi: last,
  };
  const segments: Segment[] = [];
  walk(virtual, first, last, segments);

  const total = last - first;
  const byId = new Map<
    string,
    {
      firstFrom: number;
      node: Node;
      queuedMs: number;
      runSegments: Array<readonly [number, number]>;
      selfMs: number;
    }
  >();
  let untracedMs = 0;
  for (const seg of segments) {
    const length = seg.to - seg.from;
    if (seg.node === virtual) {
      untracedMs += length;
      continue;
    }
    const queued = overlap(seg.from, seg.to, seg.node.start, seg.node.runStart);
    const acc = byId.get(seg.node.event.spanId) ?? {
      node: seg.node,
      firstFrom: seg.from,
      queuedMs: 0,
      runSegments: [],
      selfMs: 0,
    };
    acc.firstFrom = Math.min(acc.firstFrom, seg.from);
    acc.queuedMs += queued;
    acc.selfMs += length - queued;
    // Own time outside the queue interval: after the run start, and (through a skewed child's
    // enclosure) before the span's own start.
    const skewTo = Math.min(seg.to, seg.node.start);
    if (skewTo > seg.from) acc.runSegments.push([seg.from, skewTo]);
    const runFrom = Math.max(seg.from, seg.node.runStart);
    if (seg.to > runFrom) acc.runSegments.push([runFrom, seg.to]);
    byId.set(seg.node.event.spanId, acc);
  }

  const steps = [...byId.values()]
    .sort((a, b) => a.firstFrom - b.firstFrom)
    .map(({ node, queuedMs, runSegments, selfMs }) => ({
      event: node.event,
      queuedMs,
      runSegments: runSegments.sort((a, b) => a[0] - b[0]),
      selfMs,
      share: total === 0 ? 0 : (selfMs + queuedMs) / total,
    }));
  return { traceId, totalMs: total, untracedMs, steps };
}
