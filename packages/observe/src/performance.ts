// Browser Performance API bridges. `withPerformanceMeasures` mirrors every span a sink receives
// into `performance.measure`, so a Chrome performance recording shows traced actions as named
// measures carrying their trace id. `observeMainThread` feeds longtask and event-timing entries
// into a sink: a longtask becomes a wait step inside each trace whose span overlapped it, so
// main-thread blocking shows on that trace's critical path. Both are sink wrappers, so they run
// only for spans that tracing already decided to record. Where the API is absent (Node without
// `performance.measure`, a worker without `PerformanceObserver`, an old browser) each returns the
// sink unchanged.
//
// Span timestamps are wall-clock (`Date.now`); the performance timeline counts from
// `performance.timeOrigin`, so `start = t - timeOrigin`.

import { redact, type Redacted } from './redact.js';
import type { TraceEvent, TraceSink } from './trace.js';

/** The slice of `Performance` {@link withPerformanceMeasures} uses. */
export interface PerformanceMeasurer {
  clearMeasures: (name?: string) => void;
  measure: (
    name: string,
    options: { detail?: unknown; duration?: number; start?: number }
  ) => unknown;
  readonly timeOrigin: number;
}

/** Options for {@link withPerformanceMeasures}. */
export interface PerformanceMeasureOptions {
  /** Performance object to write to. Default `globalThis.performance` when it has `measure`. */
  performance?: PerformanceMeasurer;
  /** Keep the measures in the performance timeline buffer. Default `false`: each measure is
   * cleared right after it is written, so a long session does not grow the buffer. A recording or
   * a `PerformanceObserver` still receives it. */
  retainEntries?: boolean;
}

/** The `detail` of every measure {@link withPerformanceMeasures} writes. */
export interface TraceMeasureDetail {
  ok: boolean;
  parentSpanId?: string; // parse-once-exempt: opaque telemetry correlation id, not a domain id
  spanId: string; // parse-once-exempt: opaque telemetry correlation id, not a domain id
  traceId: string; // parse-once-exempt: opaque telemetry correlation id, not a domain id
}

// `performance` is a global in browsers, workers and Node, but an embedder can omit it or its User
// Timing methods; either reads as absent.
function globalPerformance(): PerformanceMeasurer | undefined {
  if (typeof performance === 'undefined') return undefined;
  return typeof performance.measure === 'function' &&
    typeof performance.clearMeasures === 'function'
    ? performance
    : undefined;
}

function globalObserver(): MainThreadObserverConstructor | undefined {
  if (typeof PerformanceObserver === 'undefined') return undefined;
  // The DOM and Node constructor types differ in callback and option shapes this module does not
  // use; the entries it reads are the ones `MainThreadEntry` names.
  const observer: unknown = PerformanceObserver;
  return observer as MainThreadObserverConstructor;
}

/**
 * Wrap `sink` so each event is also written as `performance.measure('<boundary>:<op>', …)` over
 * its run interval, with a {@link TraceMeasureDetail} as `detail`; an event with `queuedMs` also
 * gets a `'<boundary>:<op> queued'` measure over its wait. An event that starts before the
 * timeline's origin is not measured. Returns `sink` itself when no Performance API is available.
 */
export function withPerformanceMeasures(
  sink: TraceSink,
  options: PerformanceMeasureOptions = {}
): TraceSink {
  const perf = options.performance ?? globalPerformance();
  if (perf === undefined) return sink;
  const retain = options.retainEntries ?? false;
  const write = (name: string, start: number, duration: number, detail: TraceMeasureDetail) => {
    if (start < 0) return;
    perf.measure(name, { start, duration, detail });
    if (!retain) perf.clearMeasures(name);
  };
  return (event) => {
    const name = `${event.boundary}:${event.op}`;
    const detail: TraceMeasureDetail = {
      traceId: event.traceId,
      spanId: event.spanId,
      ok: event.ok,
      ...(event.parentSpanId === undefined ? {} : { parentSpanId: event.parentSpanId }),
    };
    const start = event.t - perf.timeOrigin;
    if (event.queuedMs !== undefined && event.queuedMs > 0) {
      write(`${name} queued`, start - event.queuedMs, event.queuedMs, detail);
    }
    write(name, start, event.durationMs, detail);
    sink(event);
  };
}

/** The slice of a `PerformanceEntry` (longtask or event timing) {@link observeMainThread} reads. */
export interface MainThreadEntry {
  readonly duration: number;
  readonly entryType: string;
  /** Event timing only: non-zero for entries that belong to a user interaction. */
  readonly interactionId?: number;
  readonly name: string;
  /** Event timing only. */
  readonly processingEnd?: number;
  /** Event timing only. */
  readonly processingStart?: number;
  readonly startTime: number;
}

/** The slice of the `PerformanceObserver` constructor {@link observeMainThread} uses. */
export interface MainThreadObserverConstructor {
  new (callback: (list: { getEntries: () => ReadonlyArray<MainThreadEntry> }) => void): {
    disconnect: () => void;
    observe: (options: { durationThreshold?: number; type: string }) => void;
  };
  readonly supportedEntryTypes?: ReadonlyArray<string>;
}

/** Options for {@link observeMainThread}. */
export interface MainThreadOptions {
  /** Event-timing entries shorter than this (ms) are not reported. Default 40; the platform
   * minimum is 16. */
  eventThresholdMs?: number;
  /** Span id source for emitted events. Default: per-call counter. */
  newId?: () => string;
  /** Observer constructor. Default `globalThis.PerformanceObserver`. */
  observer?: MainThreadObserverConstructor;
  /** Longtasks kept for spans that complete after the longtask is reported. Default 32. */
  pendingEntries?: number;
  /** Completed spans kept for longtasks reported after the span completed. Default 256. */
  recentSpans?: number;
  /** `performance.timeOrigin`, to turn entry times into wall-clock ms. Default the global one. */
  timeOrigin?: number;
}

/** A running {@link observeMainThread} bridge. */
export interface MainThreadObserver {
  /** Stop observing. */
  disconnect: () => void;
  /** Pass to `instrument`/`traced`/`startSpan` in place of the wrapped sink. */
  sink: TraceSink;
}

/** Boundary label of every event {@link observeMainThread} emits. */
export const MAIN_THREAD_BOUNDARY = 'main-thread';

interface Block {
  attributed: Set<string>;
  end: number;
  params: Redacted;
  start: number;
}

/**
 * Observe longtask and event-timing entries and feed them into `sink` (boundary
 * {@link MAIN_THREAD_BOUNDARY}):
 *
 * - every longtask once as `op: 'longtask'` in its own trace, run time = the task;
 * - every longtask again as `op: 'blocked:longtask'` inside each trace whose span overlapped it: a
 *   child of the latest-starting overlapping span, `durationMs` 0 and `queuedMs` the overlap, so on
 *   the critical path it is wait time;
 * - every event-timing entry once as `op: 'event:<type>'` in its own trace: `queuedMs` the input
 *   delay, run time processing plus presentation, `params` `{ interactionId, inputDelayMs,
 *   processingMs, presentationMs }`.
 *
 * Spans reach the overlap check through the returned `sink`, so pass that to the tracers. Without
 * `PerformanceObserver` (Node, a worker, an old browser) the returned sink is `sink` and nothing
 * is observed.
 */
export function observeMainThread(
  sink: TraceSink,
  options: MainThreadOptions = {}
): MainThreadObserver {
  const Observer = options.observer ?? globalObserver();
  const supported = Observer?.supportedEntryTypes ?? [];
  const types = ['longtask', 'event'].filter((type) => supported.includes(type));
  if (Observer === undefined || types.length === 0) return { sink, disconnect: () => {} };

  const timeOrigin =
    options.timeOrigin ?? (typeof performance === 'undefined' ? 0 : performance.timeOrigin);
  const recentCap = options.recentSpans ?? 256;
  const pendingCap = options.pendingEntries ?? 32;
  let counter = 0;
  const newId = options.newId ?? (() => `mt${(counter += 1).toString(36)}`);
  const recent: TraceEvent[] = [];
  const pending: Block[] = [];

  const attribute = (block: Block, span: TraceEvent): void => {
    if (block.attributed.has(span.traceId)) return;
    const from = Math.max(block.start, span.t);
    const to = Math.min(block.end, span.t + span.durationMs);
    if (to <= from) return;
    block.attributed.add(span.traceId);
    sink({
      boundary: MAIN_THREAD_BOUNDARY,
      op: 'blocked:longtask',
      params: block.params,
      traceId: span.traceId,
      spanId: newId(),
      parentSpanId: span.spanId,
      t: to,
      durationMs: 0,
      queuedMs: to - from,
      ok: true,
    });
  };

  const onLongTask = (entry: MainThreadEntry): void => {
    const start = timeOrigin + entry.startTime;
    const block: Block = {
      start,
      end: start + entry.duration,
      params: redact({ durationMs: entry.duration }, { numbers: 'keep' }),
      attributed: new Set(),
    };
    sink({
      boundary: MAIN_THREAD_BOUNDARY,
      op: 'longtask',
      params: block.params,
      traceId: newId(),
      spanId: newId(),
      t: start,
      durationMs: entry.duration,
      ok: true,
    });
    // Latest-starting overlapping span per trace: the innermost one that was running.
    const byTrace = new Map<string, TraceEvent>();
    for (const span of recent) {
      // A span without positive overlap, such as a zero-duration one, must not stand for its trace.
      if (Math.min(block.end, span.t + span.durationMs) <= Math.max(block.start, span.t)) continue;
      const seen = byTrace.get(span.traceId);
      if (seen === undefined || span.t >= seen.t) byTrace.set(span.traceId, span);
    }
    for (const span of byTrace.values()) attribute(block, span);
    pending.push(block);
    if (pending.length > pendingCap) pending.shift();
  };

  const onEvent = (entry: MainThreadEntry): void => {
    const start = timeOrigin + entry.startTime;
    const processingStart = entry.processingStart ?? entry.startTime;
    const processingEnd = entry.processingEnd ?? processingStart;
    const inputDelayMs = Math.max(0, processingStart - entry.startTime);
    const processingMs = Math.max(0, processingEnd - processingStart);
    const presentationMs = Math.max(0, entry.startTime + entry.duration - processingEnd);
    sink({
      boundary: MAIN_THREAD_BOUNDARY,
      op: `event:${entry.name}`,
      // The browser's own timings, not user data.
      params: redact(
        {
          interactionId: entry.interactionId ?? 0,
          inputDelayMs,
          processingMs,
          presentationMs,
        },
        { numbers: 'keep' }
      ),
      traceId: newId(),
      spanId: newId(),
      t: start + inputDelayMs,
      durationMs: processingMs + presentationMs,
      queuedMs: inputDelayMs,
      ok: true,
    });
  };

  const observer = new Observer((list) => {
    for (const entry of list.getEntries()) {
      if (entry.entryType === 'longtask') onLongTask(entry);
      else if (entry.entryType === 'event') onEvent(entry);
    }
  });
  for (const type of types) {
    observer.observe(
      type === 'event'
        ? { type, durationThreshold: Math.max(16, options.eventThresholdMs ?? 40) }
        : { type }
    );
  }

  return {
    sink: (event) => {
      sink(event);
      for (const block of pending) attribute(block, event);
      recent.push(event);
      if (recent.length > recentCap) recent.shift();
    },
    disconnect: () => {
      observer.disconnect();
    },
  };
}
