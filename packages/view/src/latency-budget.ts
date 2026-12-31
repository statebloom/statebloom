// Latency-budget instrumentation: a runtime primitive for timing work against a limit in
// milliseconds that the caller chooses.
// `measureBudget` wraps an operation, times it, and runs it through a gate whose over-budget
// behavior follows the codebase's "fail loud in dev/test, calm in production" rule: a strict-mode
// overrun throws a descriptive error so it surfaces immediately; a lenient-mode overrun reports the
// fact (for telemetry or a calm UI notice) and lets the operation's result through unharmed.
//
// The mode governs the gates an application calls. The library's own gate (the grid's
// `grid-key-handler`, which times the synchronous key handler, the adopter's `onActivate` included,
// and stops before paint) passes `mode: 'lenient'` and reports an overrun as a development
// diagnostic instead: a library gate must not throw out of an event listener around code the
// application wrote.
//
// This module is pure and has no import-time side effects (see `sideEffects` in package.json).
import type { Dispose } from './signals.js';
import { LATENCY_BUDGET_EXCEEDED } from './diagnostic-registry.js';
import { isProductionEnvironment, processEnv } from './environment.js';

/** The immutable record of a single timed measurement. Handed to every `onReport` sink and carried
 *  on a thrown {@link LatencyBudgetError} for telemetry. */
export interface BudgetReport {
  /** The budget the caller declared, in milliseconds. */
  readonly budgetMs: number;
  /** The measured wall-clock duration, in milliseconds. */
  readonly durationMs: number;
  /** Human/telemetry label for the measured operation, e.g. `'open-task-panel'`. */
  readonly name: string;
  /** Trace of this run, when a {@link BudgetOptions.span} recorded one: pass it to the trace
   *  buffer's `criticalPath` to see where an overrun spent its time. */
  readonly traceId?: string; // parse-once-exempt: opaque telemetry correlation id, not a domain id
  /** `true` when `durationMs <= budgetMs`. */
  readonly withinBudget: boolean;
}

/**
 * How the gate reacts to an over-budget measurement:
 *  - `'strict'`  — fail loud: throw a {@link LatencyBudgetError}. The default in dev, and in test
 *    when `PERF_STRICT=1`.
 *  - `'lenient'` — degrade calmly: report the overrun and return the result. The production posture.
 */
export type BudgetMode = 'strict' | 'lenient';

/** Thrown by the gate in strict mode when a measurement exceeds its budget. Carries the full
 *  {@link BudgetReport} so a handler (or test) can inspect the numbers, not just parse a string. */
export class LatencyBudgetError extends Error {
  readonly report: BudgetReport;
  constructor(report: BudgetReport) {
    const over = (report.durationMs - report.budgetMs).toFixed(2);
    super(
      `[${LATENCY_BUDGET_EXCEEDED.code}] latency budget exceeded: "${report.name}" took ${report.durationMs}ms, ` +
        `budget ${report.budgetMs}ms (over by ${over}ms). ` +
        `Strict mode throws; setBudgetMode('lenient') at bootstrap, or { mode: 'lenient' } on this ` +
        `gate, reports the overrun to onReport instead. ` +
        `See: ${LATENCY_BUDGET_EXCEEDED.url}.`
    );
    this.name = 'LatencyBudgetError';
    this.report = report;
  }
}

/** Trace identity of a measured run, handed to the measured function so the ops it starts can join
 *  the trace. Same shape as `@statebloom/observe`'s `TraceContext`. */
export interface BudgetTraceContext {
  readonly spanId: string; // parse-once-exempt: opaque trace id, not an entity id
  readonly traceId: string; // parse-once-exempt: opaque trace id, not an entity id
}

/** A trace span opened around one measurement. `@statebloom/observe`'s `startSpan` returns one. */
export interface BudgetSpan {
  readonly context: BudgetTraceContext;
  /** Close the span after the measured function returned or settled. */
  end: () => void;
  /** Close the span with the error the measured function threw or rejected with. */
  fail: (thrown: unknown) => void;
  /** `false` when the trace is not being recorded (not sampled): the report carries no trace id. */
  readonly recording: boolean;
}

/** Per-call overrides for {@link assertWithinBudget}/{@link measureBudget}/{@link measureBudgetAsync}. */
export interface BudgetOptions {
  /** Override the module-wide mode for this one call. */
  mode?: BudgetMode;
  /** Injectable monotonic clock (ms). Defaults to `performance.now()`. Tests inject a fake clock
   *  for determinism. */
  now?: () => number;
  /** Called with the report for every measurement (within budget or not) before the gate acts —
   *  the seam for telemetry and a calm production UI notice. */
  onReport?: (report: BudgetReport) => void;
  /** Opens a trace span named after the measurement, or returns `undefined` when tracing is off,
   *  e.g. `(name) => startSpan('budget', name, {}, buffer.sink)` with `@statebloom/observe`. The
   *  span closes before `onReport` runs, so the report's `traceId` already resolves in the buffer. */
  span?: (name: string) => BudgetSpan | undefined;
}

function defaultNow(): number {
  return performance.now();
}

// The module-wide default mode. Probed once from the environment: a production build degrades
// calmly, development fails loud, and test has its own rule below. The production arm uses the
// shared `isProductionEnvironment()`, whose bare `process.env.NODE_ENV` read is what bundlers
// replace, so a production browser bundle with no `process` global defaults to lenient. The indirect
// `processEnv()` probe must not be used for this arm: no bundler replaces it, so such a bundle would
// throw `LatencyBudgetError` out of a production keydown listener. An unbundled import-map page has
// no replacement and no `process`, so it gets the development (strict) posture; an app can still
// override with `setBudgetMode` during bootstrap.
function detectDefaultMode(): BudgetMode {
  if (isProductionEnvironment()) return 'lenient';
  // `NODE_ENV === 'test'` and `PERF_STRICT` only come from a real Node `process.env` (Vitest), never
  // from a bundler define, so the runtime `processEnv()` probe is the right read for them.
  const env = processEnv();
  // Under the parallel vitest/turbo `test` run, real wall-clock measurements are subject to
  // CPU contention across ~25 concurrently building/testing packages and can spuriously exceed
  // even a generous budget — that's noise, not a regression signal, for functional tests
  // that only incidentally exercise a wired call site. Default to lenient there; PERF_STRICT=1
  // opts a run back into strict mode.
  if (env?.NODE_ENV === 'test' && env?.PERF_STRICT !== '1') return 'lenient';
  return 'strict';
}

let moduleMode: BudgetMode = detectDefaultMode();

/**
 * Set the process-wide default over-budget posture. Apps call this once at bootstrap. It governs
 * the gates the application measures itself; the library's own gates are always lenient.
 */
export function setBudgetMode(mode: BudgetMode): void {
  moduleMode = mode;
}

/** The current process-wide default over-budget posture. */
export function getBudgetMode(): BudgetMode {
  return moduleMode;
}

/**
 * The gate primitive. Reports the measurement, then — if it exceeded budget — either throws
 * (strict) or returns quietly (lenient). Exposed for callers that measure duration themselves
 * (e.g. from a `PerformanceObserver` or a boot timer) and only want the budget decision.
 */
export function assertWithinBudget(report: BudgetReport, options?: BudgetOptions): void {
  options?.onReport?.(report);
  if (report.withinBudget) return;
  const mode = options?.mode ?? moduleMode;
  if (mode === 'strict') {
    throw new LatencyBudgetError(report);
  }
  // lenient: already reported above; let the operation's result through calmly.
}

function makeReport(
  name: string,
  budgetMs: number,
  durationMs: number,
  span: BudgetSpan | undefined
): BudgetReport {
  return {
    name,
    budgetMs,
    durationMs,
    withinBudget: durationMs <= budgetMs,
    ...(span?.recording === true ? { traceId: span.context.traceId } : {}),
  };
}

/**
 * Time a synchronous operation against a budget and gate the result. With `options.span`, the run
 * is a trace span: `fn` receives its context and the report carries its trace id.
 *
 * @example
 *   const panel = measureBudget('open-task-panel', 100, () => openPanel());
 */
export function measureBudget<T>(
  name: string,
  budgetMs: number,
  fn: (trace: BudgetTraceContext | undefined) => T,
  options?: BudgetOptions
): T {
  const now = options?.now ?? defaultNow;
  const span = options?.span?.(name);
  const start = now();
  let value: T;
  try {
    value = fn(span?.context);
  } catch (thrown) {
    span?.fail(thrown);
    throw thrown;
  }
  const durationMs = now() - start;
  span?.end();
  assertWithinBudget(makeReport(name, budgetMs, durationMs, span), options);
  return value;
}

/**
 * Time an async operation against a budget and gate the result. The measured window spans the
 * awaited settlement of `fn`, so the budget covers the whole async operation, not just its sync
 * prologue. `options.span` works as for {@link measureBudget}.
 *
 * @example
 *   const rows = await measureBudgetAsync('load-shape', 200, () => source.query(params));
 */
export async function measureBudgetAsync<T>(
  name: string,
  budgetMs: number,
  fn: (trace: BudgetTraceContext | undefined) => Promise<T>,
  options?: BudgetOptions
): Promise<T> {
  const now = options?.now ?? defaultNow;
  const span = options?.span?.(name);
  const start = now();
  let value: T;
  try {
    value = await fn(span?.context);
  } catch (thrown) {
    span?.fail(thrown);
    throw thrown;
  }
  const durationMs = now() - start;
  span?.end();
  assertWithinBudget(makeReport(name, budgetMs, durationMs, span), options);
  return value;
}

// ---------------------------------------------------------------------------------------------------
// Input-to-paint latency
// ---------------------------------------------------------------------------------------------------

/** One input event's wait for the paint that shows its result. */
export interface InputLatencySample {
  /** Milliseconds from the event's timestamp to just after the next paint. */
  readonly latencyMs: number;
  /** The event type, e.g. `'keydown'`. */
  readonly type: string;
}

/** Input-to-paint latency since the observer started or was last reset. */
export interface InputLatencyStats {
  readonly avgMs: number;
  readonly count: number;
  /** The most recent sample, or `undefined` before any. */
  readonly last: InputLatencySample | undefined;
  /** The slowest sample observed, in milliseconds. */
  readonly maxMs: number;
  /** Samples over `budgetMs`; always 0 when no budget was given. */
  readonly overBudget: number;
}

/** Options for {@link observeInputLatency}. */
export interface InputLatencyOptions {
  /** Budget in milliseconds; a sample over it counts in {@link InputLatencyStats.overBudget}, and
   *  each sample is also reported to `onReport` as a {@link BudgetReport}. */
  budgetMs?: number;
  /** Event types to time. Default `['keydown', 'pointerdown']`. */
  events?: readonly string[];
  /** Runs `done` just after the next paint. Defaults to the first message-channel task after the
   *  next animation frame, which the browser runs once that frame has been presented. Tests inject
   *  a deterministic one. */
  nextPaint?: (done: () => void) => void;
  /** Injectable monotonic clock (ms). Defaults to `performance.now()`. */
  now?: () => number;
  /** Called with a {@link BudgetReport} named `input-to-paint:<type>` for each sample, when
   *  `budgetMs` is set. Never throws and never gates: an input handler must not fail the page. */
  onReport?: (report: BudgetReport) => void;
  /** Where to listen. Defaults to `document`; with no `document`, the observer records nothing. */
  target?: EventTarget;
}

/** A running input-latency observer. */
export interface InputLatencyObserver {
  /** Forget every sample. */
  reset(): void;
  stats(): InputLatencyStats;
  /** Remove the listeners; samples whose paint is still pending are dropped. */
  stop(): void;
  /** `listener` runs with the new stats after each sample. */
  subscribe(listener: (stats: InputLatencyStats) => void): Dispose;
}

const DEFAULT_INPUT_EVENTS: readonly string[] = ['keydown', 'pointerdown'];

function defaultNextPaint(done: () => void): void {
  if (typeof requestAnimationFrame !== 'function' || typeof MessageChannel !== 'function') {
    setTimeout(done, 0);
    return;
  }
  requestAnimationFrame(() => {
    // A task posted from the frame callback runs after the frame's paint.
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      done();
    };
    channel.port2.postMessage(null);
  });
}

/**
 * Measure input-to-paint latency: the time from an input event's timestamp to just after the next
 * paint, which is what the user perceives and what an fps counter hides (a page can hold 60 fps
 * while every keypress waits several frames behind a long task). Events that land before the same
 * paint share one frame callback but each keep their own start time.
 *
 * The event's own `timeStamp` is the start, so time the event spent queued behind other work counts.
 * A timestamp that is not on the `now()` clock (or is in its future) falls back to the time the
 * listener ran, so the sample can only under-report, never go negative.
 *
 * This module stays free of import-time effects: nothing listens until this is called, and `stop()`
 * removes everything it added.
 *
 * @example
 *   const input = observeInputLatency({ budgetMs: 100 });
 *   input.subscribe((s) => console.log(s.last?.latencyMs));
 */
export function observeInputLatency(options?: InputLatencyOptions): InputLatencyObserver {
  const now = options?.now ?? defaultNow;
  const nextPaint = options?.nextPaint ?? defaultNextPaint;
  const budgetMs = options?.budgetMs;
  const types = options?.events ?? DEFAULT_INPUT_EVENTS;
  const target = options?.target ?? (typeof document === 'undefined' ? undefined : document);
  const listeners = new Set<(stats: InputLatencyStats) => void>();
  let pending: Array<{ start: number; type: string }> = [];
  let frameScheduled = false;
  let epoch = 0;
  let count = 0;
  let total = 0;
  let maxMs = 0;
  let overBudget = 0;
  let last: InputLatencySample | undefined;

  const stats = (): InputLatencyStats => ({
    avgMs: count === 0 ? 0 : total / count,
    count,
    last,
    maxMs,
    overBudget,
  });

  const settle = (scheduledIn: number): void => {
    if (scheduledIn !== epoch) return;
    frameScheduled = false;
    const end = now();
    const batch = pending;
    pending = [];
    for (const { start, type } of batch) {
      const latencyMs = Math.max(0, end - start);
      count++;
      total += latencyMs;
      if (latencyMs > maxMs) maxMs = latencyMs;
      last = { latencyMs, type };
      if (budgetMs !== undefined) {
        if (latencyMs > budgetMs) overBudget++;
        options?.onReport?.(makeReport(`input-to-paint:${type}`, budgetMs, latencyMs, undefined));
      }
    }
    const snapshot = stats();
    for (const listener of Array.from(listeners)) listener(snapshot);
  };

  const onInput = (event: Event): void => {
    const at = now();
    const start = event.timeStamp > 0 && event.timeStamp <= at ? event.timeStamp : at;
    pending.push({ start, type: event.type });
    if (frameScheduled) return;
    frameScheduled = true;
    const scheduledIn = epoch;
    nextPaint(() => settle(scheduledIn));
  };

  for (const type of types)
    target?.addEventListener(type, onInput, { capture: true, passive: true });

  return {
    reset() {
      epoch++;
      pending = [];
      frameScheduled = false;
      count = 0;
      total = 0;
      maxMs = 0;
      overBudget = 0;
      last = undefined;
    },
    stop() {
      epoch++;
      pending = [];
      for (const type of types) target?.removeEventListener(type, onInput, { capture: true });
    },
    stats,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
