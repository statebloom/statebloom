// Boundary tracing: spans for the main-thread/worker protocol and the write path, built on the
// published `traced()` of `@statebloom/observe`. A trace context crosses the worker boundary as the
// optional `trace` field of a message (`TraceCarrier`, protocol.ts); the receiver decodes it with
// `traceParent` and opens its spans as children, so one `criticalPath()` covers both sides.
//
// Off costs a null check: every call site holds an optional `TraceSettings` and does nothing when it
// is absent or `enabled: false`. With `enabled` omitted, `traced()`'s own gate applies (on outside
// production, off in production).
import {
  createTraceBuffer,
  decodeTraceContext,
  encodeTraceContext,
  recordGauge,
  SpanError,
  startSpan,
  traced,
  type InstrumentOptions,
  type Span,
  type TraceBuffer,
  type TraceContext,
  type TracedOptions,
  type TraceSink,
} from '@statebloom/observe';
import type { BootTiming } from './boot.js';
import type { StoreCore, StoreEvent, StoreRequest, TraceCarrier } from './protocol.js';

/** Where spans go and how they are gated; the injectable clocks and id source are for tests. */
export interface TraceSettings extends Pick<
  InstrumentOptions,
  'clock' | 'enabled' | 'newId' | 'now'
> {
  sink: TraceSink;
}

/**
 * Tracing of a store, on the page (`createSyncedStore`) or in the worker (`createStoreCore`). On the page each
 * boundary the handle crosses (boot, intent emit, sync send and ack, store query, projection frame, and
 * the other requests it posts) opens a span through `traced()`, and the span's context rides on the
 * request as its `trace` field, so the worker's spans for it join the same trace. In the worker each
 * request, each write stored and each submit is a span. Spans land in `buffer` (a fresh one by default);
 * a snapshot of `inspect()` holds those of both. With the option absent, or `enabled: false`, nothing is
 * traced and each call site costs one null check; with `enabled` omitted, the dev/production gate of
 * `traced()` applies.
 */
export interface StoreTraceOptions extends Omit<TraceSettings, 'sink'> {
  buffer?: TraceBuffer;
}

// The spans' settings and the buffer they land in, or null when tracing is off (no option, or
// `enabled: false`).
export function traceSetup(
  trace: StoreTraceOptions | undefined
): { buffer: TraceBuffer; settings: TraceSettings } | null {
  if (trace === undefined || trace.enabled === false) return null;
  const { buffer = createTraceBuffer(), ...rest } = trace;
  return { buffer, settings: { ...rest, sink: buffer.sink } };
}

// A real context is two short ids; anything longer is not one, and is refused before it is parsed.
const MAX_ENCODED_LENGTH = 128;

/**
 * The context a received message names, or `undefined` for a message that carries none or a
 * malformed one. Never throws: a message from a peer that predates the field, or a corrupted one,
 * simply starts its own trace.
 */
export function traceParent(carrier: TraceCarrier): TraceContext | undefined {
  const encoded: unknown = carrier.trace;
  if (typeof encoded !== 'string' || encoded.length > MAX_ENCODED_LENGTH) return undefined;
  return decodeTraceContext(encoded);
}

/** The `trace` field for a message sent from inside the span `ctx`; empty when `ctx` is the off placeholder. */
export function traceField(ctx: TraceContext): TraceCarrier {
  return ctx.traceId === '' ? {} : { trace: encodeTraceContext(ctx) };
}

/** The settings as `traced()` options, parented on `parent` when there is one. */
export function spanOptions<T = unknown>(
  settings: TraceSettings,
  parent?: TraceContext,
  enqueuedAt?: number
): TracedOptions<T> {
  return {
    ...(settings.enabled === undefined ? {} : { enabled: settings.enabled }),
    ...(settings.clock === undefined ? {} : { clock: settings.clock }),
    ...(settings.newId === undefined ? {} : { newId: settings.newId }),
    ...(settings.now === undefined ? {} : { now: settings.now }),
    ...(parent === undefined ? {} : { parent }),
    ...(enqueuedAt === undefined ? {} : { enqueuedAt }),
  };
}

/** Now on the clock the settings' spans use, for an `enqueuedAt` taken now and read at run start. */
export function spanClock(settings: TraceSettings): number {
  if (settings.clock !== undefined) return settings.clock();
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Run `fn` synchronously inside a span, for boundaries that cannot await: the work happens before
 * this returns, and an error it throws reaches the caller after the span records it. `traced()` calls
 * `fn` before its first await, which is what makes the synchronous run possible.
 */
export function spanSync(
  settings: TraceSettings,
  boundary: string,
  op: string,
  params: unknown,
  fn: (ctx: TraceContext) => void,
  options: { enqueuedAt?: number | undefined; parent?: TraceContext | undefined } = {}
): void {
  const outcome: { error?: unknown; failed: boolean } = { failed: false };
  void traced(
    boundary,
    op,
    params,
    settings.sink,
    async (ctx) => {
      try {
        fn(ctx);
      } catch (error) {
        outcome.failed = true;
        outcome.error = error;
        throw error;
      }
    },
    spanOptions(settings, options.parent, options.enqueuedAt)
  ).catch(() => {
    // Recorded by `traced()` and rethrown below, to the caller.
  });
  if (outcome.failed) throw outcome.error;
}

type CoreFactory = (emit: (event: StoreEvent) => void) => StoreCore;

/**
 * Handed to a store core's factory by {@link withTracing}. The core calls it when it starts working on
 * a request its `handle` was given, which for a core that runs requests one at a time is later than
 * the call to `handle`, and runs the request it returns: the same request with its `trace` set to the
 * request's span. A request the core makes for itself, never given to `handle`, is returned unchanged.
 */
export type BeginRequest = (req: StoreRequest) => StoreRequest;

/** A store core's factory that reports when it starts each request (see {@link BeginRequest}). */
type TracedCoreFactory = (emit: (event: StoreEvent) => void, begin: BeginRequest) => StoreCore;

const untraced: BeginRequest = (req) => req;

// A clock that reads 0, then `durationMs`: the two reads `traced()` makes around a span.
function elapsedClock(durationMs: number): () => number {
  let reads = 0;
  return () => (reads++ === 0 ? 0 : durationMs);
}

/**
 * Record a worker boot's phases (`BootTiming` from `createBootTimer`) as child spans of `parent`.
 * The marks are offsets from the boot's start, so each phase runs from the previous mark to its own,
 * and the sequence ends now, when the `ready` that carried the timing arrived.
 */
export async function recordBootPhases(
  settings: TraceSettings,
  timing: BootTiming,
  parent: TraceContext
): Promise<void> {
  const startWall = (settings.now ?? Date.now)() - timing.totalMs;
  let previous = 0;
  for (const [phase, at] of Object.entries(timing.phases).sort((a, b) => a[1] - b[1])) {
    const from = previous;
    previous = at;
    await traced('boot', phase, {}, settings.sink, async () => {}, {
      ...spanOptions(settings, parent),
      clock: elapsedClock(at - from),
      now: () => startWall + from,
    });
  }
}

// Only a count is worth carrying: `traced()` redacts every string, and a sync's rows are user data.
function requestParams(req: StoreRequest): Record<string, number> {
  return req.kind === 'sync' ? { changes: req.changes.length } : {};
}

/**
 * Wrap a store core's factory so every request it handles is a span (`worker`/`<kind>`) that is a
 * child of the request's own `trace` context, and so the core sees that span's context as the
 * request's `trace`: spans the core opens for the request join the trace under it. An event the core
 * emits without a `trace` carries the span's context of the request it answers, by its `requestId`, or
 * else of the oldest one in flight, so the main thread's handling of a reply (a delta frame, a sync ack)
 * joins the same trace.
 *
 * The span opens when the core calls `begin` for the request, and its `queuedMs` is the wait from
 * the request reaching `handle` to then: the request queue's saturation. Both readings are taken on
 * `settings.clock` in the realm the core runs in, so no timestamp crosses the worker boundary. The
 * span ends when the request settles. A core must call `begin` for every request it runs; a request
 * it never begins has no span.
 *
 * The requests waiting (given to `handle` and awaiting `begin`) are the `worker`/`queued` gauge
 * (`recordGauge`), sampled when the count changes. A request the core begins inside the `handle`
 * call that gave it, as an idle core does, never shows as waiting.
 *
 * `enabled: false` hands the core a `begin` that returns the request unchanged and records nothing.
 */
export function withTracing(createCore: TracedCoreFactory, settings: TraceSettings): CoreFactory {
  if (settings.enabled === false) return (emit) => createCore(emit, untraced);
  return (emit) => {
    interface Entry {
      begun: boolean;
      ctx: TraceContext | undefined;
      readonly enqueuedAt: number;
      readonly req: StoreRequest;
      span: Span | undefined;
    }
    const inFlight: Entry[] = [];
    let waiting = 0;
    let sampled = 0;
    const sampleWaiting = (): void => {
      if (waiting === sampled) return;
      sampled = waiting;
      recordGauge('worker', 'queued', waiting, settings.sink, spanOptions(settings));
    };
    const begin: BeginRequest = (req) => {
      const entry = inFlight.find((e) => e.req === req && !e.begun);
      if (entry === undefined) return req;
      entry.begun = true;
      waiting -= 1;
      sampleWaiting();
      const parent = traceParent(req);
      const span = startSpan(
        'worker',
        req.kind,
        requestParams(req),
        settings.sink,
        spanOptions(settings, parent, entry.enqueuedAt)
      );
      // Fully off (production, unsampled): the core keeps the context the request came with.
      if (span === undefined) {
        entry.ctx = parent;
        return req;
      }
      entry.span = span;
      entry.ctx = span.context;
      return { ...req, ...traceField(span.context) };
    };
    const core = createCore((event) => {
      const answered =
        event.requestId === undefined
          ? undefined
          : inFlight.find((it) => it.req.requestId === event.requestId);
      const ctx = (answered ?? inFlight[0])?.ctx;
      // An event with a context of its own follows an earlier request than the one in flight.
      const isOwn = event.trace !== undefined || ctx === undefined || ctx.traceId === '';
      emit(isOwn ? event : { ...event, ...traceField(ctx) });
    }, begin);
    return {
      dispose: () => core.dispose(),
      async handle(req, betweenChunks) {
        const entry: Entry = {
          begun: false,
          ctx: undefined,
          enqueuedAt: spanClock(settings),
          req,
          span: undefined,
        };
        inFlight.push(entry);
        waiting += 1;
        try {
          const handled = core.handle(req, betweenChunks);
          sampleWaiting();
          await handled;
          entry.span?.end();
        } catch (thrown) {
          entry.span?.fail(thrown);
          throw thrown;
        } finally {
          inFlight.splice(inFlight.indexOf(entry), 1);
          if (!entry.begun) {
            waiting -= 1;
            sampleWaiting();
          }
        }
      },
    };
  };
}

/** A `sync/<op>` span for one inbound request, from {@link NetworkTrace.request}. */
export interface NetworkRequest {
  end(): void;
  /** End it as an error of kind `sync`, message `request failed`; `reason` is the error's `cause`,
   * which the trace event leaves out. */
  fail(reason: string): void;
}

/**
 * The inbound network as spans, driven by a sync adapter from its own transport (it alone sees
 * the snapshot requests, the stream and its reconnects). Every span is `sync`/<op>, a root span.
 * A failure is an error of kind `sync` with a fixed message (`stream dropped`, `connect refused`,
 * `request failed`); its `reason`, which can quote the server's answer, is the error's `cause`
 * and stays out of the trace event.
 *
 * - `request(op)`: one request's round trip, such as a snapshot fetch. `ran` records one that was
 *   sent before the adapter held these settings, from timings it took itself.
 * - `stream`: the time the stream is connected, as one span from the connect to the first `alive`
 *   (a heartbeat), then from each to the next, and the last to the `dropped` (an error) or
 *   `stopped` that ends the connection. Connected time after the latest of these is recorded when
 *   the next one comes.
 * - `connect`, `reconnect`: an instant span when the stream connects, the first time or after a
 *   drop, whose `queuedMs` is the wait from `connecting` or `dropped` (back-off included). An open
 *   the server `refused` is a failed one, and the wait restarts from it.
 */
export interface NetworkTrace {
  /** A heartbeat arrived: the connection is still up. */
  alive(): void;
  connected(): void;
  /** A first connect has started. */
  connecting(): void;
  /** The connection was lost; the adapter reconnects. Also a reconnect with no connection up. */
  dropped(reason: string): void;
  /**
   * Record a request that has already settled: sent at wall-clock `t`, answered `durationMs` later,
   * failed when `failure` names why.
   */
  ran(
    op: string,
    timing: { readonly durationMs: number; readonly t: number },
    failure?: string
  ): void;
  /** An open failed with the server's or the transport's answer, named in `reason`. */
  refused(reason: string): void;
  request(op: string): NetworkRequest;
  /** The adapter closed the stream: nothing is connected or waiting. */
  stopped(): void;
}

/** {@link NetworkTrace} recording into `settings`; the caller holds none when not tracing. */
export function traceNetwork(settings: TraceSettings): NetworkTrace {
  let stream: Span | undefined;
  let waitingSince: number | undefined;
  let connectedBefore = false;
  const open = (op: string, enqueuedAt?: number): Span | undefined =>
    startSpan('sync', op, {}, settings.sink, spanOptions(settings, undefined, enqueuedAt));
  const attempt = (): Span | undefined =>
    open(connectedBefore ? 'reconnect' : 'connect', waitingSince);
  return {
    alive() {
      if (stream === undefined) return;
      stream.end();
      stream = open('stream');
    },
    connected() {
      attempt()?.end();
      waitingSince = undefined;
      connectedBefore = true;
      stream?.end();
      stream = open('stream');
    },
    connecting() {
      waitingSince ??= spanClock(settings);
    },
    dropped(reason) {
      stream?.fail(new SpanError('sync', 'stream dropped', reason));
      stream = undefined;
      waitingSince ??= spanClock(settings);
    },
    ran(op, timing, failure) {
      const span = startSpan('sync', op, {}, settings.sink, {
        ...spanOptions(settings),
        clock: elapsedClock(timing.durationMs),
        now: () => timing.t,
      });
      if (failure === undefined) span?.end();
      else span?.fail(new SpanError('sync', 'request failed', failure));
    },
    refused(reason) {
      attempt()?.fail(new SpanError('sync', 'connect refused', reason));
      waitingSince = spanClock(settings);
    },
    request(op) {
      const span = open(op);
      return {
        end: () => span?.end(),
        fail: (reason) => span?.fail(new SpanError('sync', 'request failed', reason)),
      };
    },
    stopped() {
      stream?.end();
      stream = undefined;
      waitingSince = undefined;
    },
  };
}
