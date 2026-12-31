// Trace events and boundary instrumentation. A ProjectionSource is wrapped so every
// op emits a structured, redacted event: which boundary, the op, redacted params, duration,
// and ok/err. The same shape works for store/projection/sync/command boundaries, so one
// inspector renders the whole system and perf/error hotspots are obvious. Errors are values
// (the taxonomy) — nothing is swallowed; thrown rejections are summarized and re-thrown.

import type { ProjectionSource } from '@statebloom/boundaries';
import { type ErrorSummary, isDomainError } from '@statebloom/core';
import { type Redacted, redact } from './redact.js';

/** Fields common to every {@link TraceEvent}, regardless of `ok`/`err` outcome. */
export interface TraceEventBase {
  /** Boundary label, e.g. 'store' | 'projection' | 'sync' | 'command'. */
  boundary: string;
  durationMs: number;
  /** Operation, e.g. 'query' | 'subscribe'. */
  op: string;
  /** Redacted params — PII is stripped by construction (see ./redact). */
  params: Redacted;
  /** Parent span id within the same trace; absent on a root span. */
  parentSpanId?: string | undefined; // parse-once-exempt: opaque telemetry correlation id, not a domain id
  /** Time the op waited before it started running (enqueue → start), in ms. Absent when the op
   * was not queued or the enqueue time was not recorded. The op's full interval is
   * `[t - queuedMs, t + durationMs]`; `durationMs` is run time only. */
  queuedMs?: number | undefined;
  /** This op's own span id, unique within the trace. */
  spanId: string; // parse-once-exempt: opaque telemetry correlation id, not a domain id
  /** Wall-clock timestamp (ms). */
  t: number;
  /** Trace this op belongs to: every span caused by one root action shares it. */
  traceId: string; // parse-once-exempt: opaque telemetry correlation id, not a domain id
}

/** A traced op that completed successfully. */
export interface TraceOk extends TraceEventBase {
  /** Result-set size for queries (drives perf/virtualization insight). */
  count?: number | undefined;
  /** Set on a gauge sample ({@link recordGauge}) only: the gauge's value at `t`. Such an event is
   * an instant (`durationMs` 0), a trace of its own, and not an op. */
  gauge?: number | undefined;
  ok: true;
}

/** A traced op that threw; `error` is the summarized (never-swallowed) failure — see `toErrorSummary`. */
export interface TraceErr extends TraceEventBase {
  error: ErrorSummary;
  ok: false;
}

/** The event a {@link TraceSink} receives from {@link instrument}/{@link traced}: either a {@link TraceOk}
 * or a {@link TraceErr}, discriminated on `ok`. */
export type TraceEvent = TraceOk | TraceErr;
/** Callback a consumer supplies to receive {@link TraceEvent}s from {@link instrument}/{@link traced}
 * — e.g. `createTraceBuffer().sink` from `./buffer.js`, or a dev-inspector's own handler. */
export type TraceSink = (event: TraceEvent) => void;

/**
 * An error whose `message` a trace event keeps, to throw in a traced function or give to
 * {@link Span.fail}. The message must be fixed text that names no user data. Text of an exception or
 * a server, which can quote the user, goes in `cause`, which the event leaves out.
 */
export class SpanError extends Error {
  readonly kind: ErrorSummary['kind'];

  constructor(kind: ErrorSummary['kind'], message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'SpanError';
    this.kind = kind;
  }
}

// The trace reaches inspection snapshots, and the text of an error can carry user input, quoted or not
// (`user bob@example.com not found`). Only a `SpanError` keeps its text, and it is known by its class:
// a record such as a domain error looks like any other object with its fields. Of everything else the
// summary has the `kind`, when it is one of the taxonomy's, and the name of an error's class, which code
// sets. The caller still receives the thrown value itself.
function toErrorSummary(thrown: unknown): ErrorSummary {
  if (thrown instanceof SpanError) return { kind: thrown.kind, message: thrown.message };
  const kind = isDomainError(thrown) ? thrown.kind : 'query';
  return { kind, message: thrown instanceof Error ? className(thrown) : 'Thrown' };
}

function className(error: Error): string {
  // One class for many errors. The platform gives a `code` to the names it defines itself.
  if (error instanceof DOMException && error.code > 0) return error.name;
  const { constructor } = Object.getPrototypeOf(error) as { constructor: { name: string } };
  return constructor.name || 'Error';
}

// This package's one NODE_ENV probe. `@statebloom/devtools` has the same check in its internal
// `environment.ts`; neither package depends on the other for it. The bare `process.env.NODE_ENV`
// expression is what bundlers statically replace, so a browser bundle with no `process` global still
// has the value of its build. An unbundled browser/worker with no `process` throws `ReferenceError`:
// it cannot say that it is in development, so it does not count as development.
function isDevelopment(): boolean {
  try {
    return process.env.NODE_ENV !== 'production';
  } catch {
    return false;
  }
}

const defaultClock: () => number =
  typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

/** Identity of one span, handed to the traced function so work it starts can name it as parent.
 * Plain strings only (no PII, structured-clone and JSON safe) so it crosses a worker boundary
 * via {@link encodeTraceContext}/{@link decodeTraceContext}. */
export interface TraceContext {
  spanId: string; // parse-once-exempt: opaque telemetry correlation id, not a domain id
  traceId: string; // parse-once-exempt: opaque telemetry correlation id, not a domain id
}

// Placeholder handed to `fn` when tracing is off and no parent was supplied. Its empty ids never
// reach a sink: an off op emits nothing, and a span given it as parent starts a new trace.
const OFF_CONTEXT: TraceContext = { traceId: '', spanId: '' };

let realmPrefix: string | undefined;
let idCounter = 0;

// Cheap, collision-resistant across realms (main thread vs. worker): a random per-realm prefix
// plus a counter. No crypto per span, no PII. Prefix is drawn lazily so importing this module
// stays free of side effects.
function defaultNewId(): string {
  realmPrefix ??= Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  idCounter += 1;
  return `${realmPrefix}${idCounter.toString(36)}`;
}

// A word, or a UUID: hyphens anywhere else are refused.
const CONTEXT_PART = /^(\w+|[\da-f]{8}(-[\da-f]{4}){4}[\da-f]{8})$/i;

/** Serialize a {@link TraceContext} for a worker message or intent record. */
export function encodeTraceContext(ctx: TraceContext): string {
  return `${ctx.traceId}/${ctx.spanId}`;
}

/** Parse {@link encodeTraceContext} output; `undefined` for anything malformed, so untrusted
 * input can never inject arbitrary text into trace events. Each id must be letters, digits and `_`,
 * or a UUID. */
export function decodeTraceContext(encoded: string): TraceContext | undefined {
  const [traceId = '', spanId = '', ...rest] = encoded.split('/');
  const isContext = rest.length === 0 && CONTEXT_PART.test(traceId) && CONTEXT_PART.test(spanId);
  return isContext ? { traceId, spanId } : undefined;
}

/** Tuning knobs for {@link instrument} (and, via {@link SpanOptions}, {@link startSpan} and
 * {@link traced}): injectable clocks and ids for deterministic tests, plus the dev-gate/sampling
 * controls. */
export interface InstrumentOptions {
  /** Monotonic clock for durations (injectable for tests). Default performance.now. */
  clock?: () => number;
  /** Force tracing on/off. Default: on where `process.env.NODE_ENV` can be read and is not
   * `'production'`, off otherwise. `true` records every span regardless of `sampleRate`. */
  enabled?: boolean;
  /** Span/trace id source (injectable for tests). Default: per-realm prefix + counter. An id of
   * letters, digits and `_`, or a UUID, crosses a worker boundary; {@link decodeTraceContext} refuses
   * any other. */
  newId?: () => string;
  /** Wall clock for `t` (injectable for tests). Default Date.now. */
  now?: () => number;
  /** Parent span (or a getter for an ambient one). Absent: the op starts a new trace. */
  parent?: TraceContext | (() => TraceContext | undefined);
  /** Probability (0..1) of recording a trace when not `enabled` (production sampling). The
   * decision is {@link sampleTrace} of the trace id, so every span of a trace, in every realm
   * configured with the same rate, makes the same decision: a sampled trace is complete. Default 0. */
  sampleRate?: number;
}

// FNV-1a over the id's UTF-16 units, then the murmur3 finalizer so sequential ids (a shared
// prefix plus a counter) spread over the whole 32-bit range.
function hashId(id: string): number {
  let h = 0x81_1c_9d_c5;
  for (let i = 0; i < id.length; i++) {
    h = Math.imul(h ^ id.charCodeAt(i), 0x01_00_01_93);
  }
  h = Math.imul(h ^ (h >>> 16), 0x85_eb_ca_6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2_b2_ae_35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Head-based sampling decision for one trace: a pure function of `traceId` and `rate` (0..1), so
 * every span of the trace, and every realm it crosses, decides the same way without carrying a flag. */
export function sampleTrace(
  traceId: string, // parse-once-exempt: opaque telemetry correlation id, not a domain id
  rate: number
): boolean {
  if (rate >= 1) return true;
  if (rate <= 0) return false;
  return hashId(traceId) / 0x1_00_00_00_00 < rate;
}

function resolveParent(options: InstrumentOptions): TraceContext | undefined {
  const parent = typeof options.parent === 'function' ? options.parent() : options.parent;
  return parent === undefined || parent.traceId === '' ? undefined : parent;
}

/** Options for {@link startSpan}: the {@link InstrumentOptions} plus the enqueue time. */
export interface SpanOptions extends InstrumentOptions {
  /** When the op was enqueued, on the same `clock` as the run start. `queuedMs` is the gap from
   * here to the moment the span starts; omit for ops that start immediately. */
  enqueuedAt?: number;
}

/** An open span from {@link startSpan}. The first `end`/`fail` emits its event; later calls do
 * nothing. */
export interface Span {
  /** Hand to ops this span starts (as `options.parent`) so they join its trace. For a span its
   * trace's sampling decision skipped, the context still names the trace, so children make the
   * same decision. */
  readonly context: TraceContext;
  /** Emit an ok event; `count` is the result-set size, when there is one. */
  end: (count?: number) => void;
  /** Emit an err event summarizing `thrown` through the error taxonomy. */
  fail: (thrown: unknown) => void;
  /** `false` when the trace was not sampled: `end`/`fail` emit nothing. */
  readonly recording: boolean;
}

const noop = (): void => {};

/** Hand `event` to `sink`. A sink that throws must not fail the traced operation, or replace its
 * error, so its error is reported as an uncaught one. */
function emitSafely(sink: TraceSink, event: TraceEvent): void {
  try {
    sink(event);
  } catch (error) {
    queueMicrotask(() => {
      throw error;
    });
  }
}

/**
 * Open a span synchronously, for ops that are not a single awaited function ({@link traced}) or a
 * ProjectionSource ({@link instrument}). Returns `undefined` when tracing is fully off (disabled
 * and `sampleRate` 0), so the off path costs one comparison. Dev-gated and sampled like
 * {@link instrument}.
 */
export function startSpan(
  boundary: string,
  op: string,
  params: unknown,
  sink: TraceSink,
  options: SpanOptions = {}
): Span | undefined {
  const enabled = options.enabled ?? isDevelopment();
  const sampleRate = options.sampleRate ?? 0;
  if (!enabled && sampleRate <= 0) return undefined;

  const newId = options.newId ?? defaultNewId;
  const parent = resolveParent(options);
  const traceId = parent?.traceId ?? newId();
  if (!enabled && !sampleTrace(traceId, sampleRate)) {
    return {
      context: { traceId, spanId: parent?.spanId ?? traceId },
      recording: false,
      end: noop,
      fail: noop,
    };
  }

  const clock = options.clock ?? defaultClock;
  const t0 = clock();
  const spanId = newId();
  const base = {
    t: (options.now ?? Date.now)(),
    boundary,
    op,
    params: redact(params),
    traceId,
    spanId,
    ...(parent === undefined ? {} : { parentSpanId: parent.spanId }),
    ...(options.enqueuedAt === undefined ? {} : { queuedMs: Math.max(0, t0 - options.enqueuedAt) }),
  };
  let open = true;
  return {
    context: { traceId, spanId },
    recording: true,
    end: (count) => {
      if (!open) return;
      open = false;
      emitSafely(sink, {
        ...base,
        durationMs: clock() - t0,
        ok: true,
        ...(count === undefined ? {} : { count }),
      });
    },
    fail: (thrown) => {
      if (!open) return;
      open = false;
      emitSafely(sink, {
        ...base,
        durationMs: clock() - t0,
        ok: false,
        error: toErrorSummary(thrown),
      });
    },
  };
}

/**
 * Wrap any ProjectionSource so every query/subscribe emits a redacted trace event to
 * `sink`. Dev-gated by default and sampled in production. When fully off (disabled and
 * `sampleRate` 0) the original source is returned unchanged — zero overhead on the hot path.
 * Each emitted event is a span; set `options.parent` to attach it to an enclosing trace.
 * A subscribe event has `durationMs` 0.
 */
export function instrument<Params, Row>(
  boundary: string,
  source: ProjectionSource<Params, Row>,
  sink: TraceSink,
  options: InstrumentOptions = {}
): ProjectionSource<Params, Row> {
  const enabled = options.enabled ?? isDevelopment();
  const sampleRate = options.sampleRate ?? 0;
  if (!enabled && sampleRate <= 0) return source;

  // A subscribe is an instant: its event carries no duration, so its span runs on a frozen clock.
  const instantOptions: SpanOptions = { ...options, clock: () => 0 };
  const traceSubscribe = (params: Params): void => {
    startSpan(boundary, 'subscribe', params, sink, instantOptions)?.end();
  };

  const { setWindow, subscribeFrames } = source;
  return {
    // Forward the optional scroll-window member; omit it when the inner source has none, so
    // the wrapper's shape matches the source's (and dev matches production, which returns `source`).
    ...(setWindow === undefined
      ? {}
      : {
          setWindow: (start: number, end: number): void => {
            setWindow.call(source, start, end);
          },
        }),
    async query(params) {
      const span = startSpan(boundary, 'query', params, sink, options);
      if (span === undefined) return source.query(params);
      try {
        const result = await source.query(params);
        span.end(result.count);
        return result;
      } catch (thrown) {
        span.fail(thrown);
        throw thrown;
      }
    },
    subscribe(params, onChange) {
      traceSubscribe(params);
      return source.subscribe(params, onChange);
    },
    // Forward the optional per-frame member too, so a traced source keeps same-frame delivery.
    ...(subscribeFrames === undefined
      ? {}
      : {
          subscribeFrames(params: Params, onFrame: Parameters<typeof subscribeFrames>[1]) {
            traceSubscribe(params);
            return subscribeFrames.call(source, params, onFrame);
          },
        }),
  };
}

/** Options for {@link recordGauge}: the gate, sampling and the injectable wall clock and ids. */
export type GaugeOptions = Pick<InstrumentOptions, 'enabled' | 'newId' | 'now' | 'sampleRate'>;

/**
 * Record one sample of a gauge, such as a queue's length, as an ok event with `gauge` set: `op`
 * names the gauge, `t` is now, `durationMs` is 0, and the event starts a trace of its own. A gauge
 * reports work that has no span yet (requests or intents still waiting), which a span, emitted
 * once its op has run, cannot. Dev-gated and sampled like {@link startSpan}; fully off, it costs
 * one comparison.
 */
export function recordGauge(
  boundary: string,
  op: string,
  value: number,
  sink: TraceSink,
  options: GaugeOptions = {}
): void {
  const enabled = options.enabled ?? isDevelopment();
  const sampleRate = options.sampleRate ?? 0;
  if (!enabled && sampleRate <= 0) return;
  const newId = options.newId ?? defaultNewId;
  const traceId = newId();
  if (!enabled && !sampleTrace(traceId, sampleRate)) return;
  emitSafely(sink, {
    t: (options.now ?? Date.now)(),
    boundary,
    op,
    params: redact({}),
    traceId,
    spanId: newId(),
    durationMs: 0,
    ok: true,
    gauge: value,
  });
}

/** Options for {@link traced}: the {@link SpanOptions} plus an optional count extractor. */
export interface TracedOptions<T> extends SpanOptions {
  /** Extract a result-set size for the ok event (e.g. a ProjectionResult's `count`). */
  count?: (result: T) => number | undefined;
}

/**
 * Time an arbitrary async op and emit one redacted trace event to `sink` (ok or err via the
 * error taxonomy), then return/re-throw. Generalizes {@link instrument} to boundaries that are
 * not a ProjectionSource (the worker's write-path / protocol ops). Dev-gated by default and
 * sample-able in production — same convention as {@link instrument}; when fully off, runs `fn`
 * with zero tracing overhead.
 *
 * `fn` receives this span's {@link TraceContext}: pass it as `options.parent` to ops it starts so
 * they join the trace as children. When tracing is fully off, `fn` receives `options.parent` (or an
 * empty placeholder), never emitting anything.
 */
export async function traced<T>(
  boundary: string,
  op: string,
  params: unknown,
  sink: TraceSink,
  fn: (ctx: TraceContext) => Promise<T>,
  options: TracedOptions<T> = {}
): Promise<T> {
  const span = startSpan(boundary, op, params, sink, options);
  if (span === undefined) return fn(resolveParent(options) ?? OFF_CONTEXT);
  // While `fn` runs synchronously (up to its first await), this recorded span is the active one.
  const outer = active;
  if (span.recording) active = { context: span.context, options, sink };
  try {
    let pending: Promise<T>;
    try {
      pending = fn(span.context);
    } finally {
      active = outer;
    }
    const result = await pending;
    span.end(span.recording ? options.count?.(result) : undefined);
    return result;
  } catch (thrown) {
    span.fail(thrown);
    throw thrown;
  }
}

/** The recorded span whose function is running synchronously right now; see {@link activeTrace}. */
interface ActiveSpan {
  context: TraceContext;
  options: InstrumentOptions;
  sink: TraceSink;
}

let active: ActiveSpan | undefined;

/**
 * Capture the trace the caller is running inside, to open spans in it later. Returns `undefined`
 * unless the caller runs synchronously inside the function of a recorded {@link traced} span (so
 * when tracing is off, or the trace was not sampled, this is a single comparison and nothing is
 * allocated). Otherwise returns the span's `sink` and {@link SpanOptions} for {@link startSpan}: the
 * span's clocks and id source, its context as `parent`, and `enqueuedAt` read now, so a span
 * opened later from the work this caller schedules reports the wait as `queuedMs`. A child of
 * that span replaces `parent` with the span's own `context`.
 *
 * This is how a consumer that is handed work by a traced op and runs it later, such as a view's
 * scheduled render, joins the trace without the op passing it a context.
 */
export function activeTrace(): { options: SpanOptions; sink: TraceSink } | undefined {
  if (active === undefined) return undefined;
  const { context, options, sink } = active;
  const clock = options.clock ?? defaultClock;
  return {
    sink,
    options: {
      ...(options.clock === undefined ? {} : { clock: options.clock }),
      ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
      ...(options.newId === undefined ? {} : { newId: options.newId }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.sampleRate === undefined ? {} : { sampleRate: options.sampleRate }),
      parent: context,
      enqueuedAt: clock(),
    },
  };
}
