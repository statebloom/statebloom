// A bounded ring-buffer sink that the dev inspector reads from.
// Oldest events are dropped once capacity is reached, so a long-running session never
// leaks memory through tracing.

import { type CriticalPath, criticalPath } from './critical-path.js';
import type { TraceEvent, TraceErr, TraceSink } from './trace.js';

/** A bounded ring-buffer sink for {@link TraceEvent}s and the read views a dev inspector needs
 * over it: everything, errors only, the slowest N, and per-trace views. See {@link createTraceBuffer}. */
export interface TraceBuffer {
  /** Snapshot of buffered events, oldest first. */
  all: () => ReadonlyArray<TraceEvent>;
  clear: () => void;
  /** Critical path of one buffered trace; `undefined` if no event of it is buffered. */
  criticalPath: (traceId: string) => CriticalPath | undefined; // parse-once-exempt: opaque telemetry correlation id, not a domain id
  /** Only the error events. */
  errors: () => ReadonlyArray<TraceErr>;
  /** Pass to `instrument` as its sink. */
  sink: TraceSink;
  /** The `n` slowest events by duration, descending. */
  slowest: (n?: number) => ReadonlyArray<TraceEvent>;
  /** Buffered events of one trace, oldest first. */
  trace: (traceId: string) => ReadonlyArray<TraceEvent>; // parse-once-exempt: opaque telemetry correlation id, not a domain id
}

/** Construct a {@link TraceBuffer} holding at most `capacity` events; the oldest is dropped once
 * capacity is reached, so a long-running session never leaks memory through tracing. `capacity` is a
 * whole number from 0, or `Infinity` to drop none; any other throws a `RangeError`. */
export function createTraceBuffer(capacity = 500): TraceBuffer {
  // The remainder of `Infinity` is `NaN`.
  if (!(capacity >= 0) || capacity % 1) {
    throw new RangeError(`[observe] the capacity cannot be ${capacity}`);
  }
  let buf: TraceEvent[] = [];
  return {
    sink: (event) => {
      buf.push(event);
      if (buf.length > capacity) buf.shift();
    },
    all: () => buf.slice(),
    slowest: (n = 5) => [...buf].sort((a, b) => b.durationMs - a.durationMs).slice(0, n),
    errors: () => buf.filter((e): e is TraceErr => !e.ok),
    trace: (traceId) => buf.filter((e) => e.traceId === traceId),
    criticalPath: (traceId) => criticalPath(buf, traceId),
    clear: () => {
      buf = [];
    },
  };
}
