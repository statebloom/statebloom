# @statebloom/observe

Small, generic tracing/observability primitives for StateBloom's boundary layers: redact arbitrary
params for safe logging, wrap a boundary (a `ProjectionSource`, any async op, or a synchronous span)
so every call emits a structured, redacted trace event, buffer those events in a bounded ring for a
dev inspector to read, and read them back as critical paths, latency histograms, per-resource USE
figures, and CPU vs. non-CPU splits. One inspector shape works for the store/projection/sync/command
boundaries alike, and perf/error hotspots become visible without ever logging raw, unredacted user
data.

## One entry point

`@statebloom/observe` is the only entry point; its exports are a stable, curated public API.

| Module             | Exports                                                                                                                                                                                                                                                                                                                                                       | For                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `redact.ts`        | `redact`, `Redacted`, `RedactOptions`                                                                                                                                                                                                                                                                                                                         | Stripping PII from params before they reach an event.                                           |
| `trace.ts`         | `TraceEvent`, `TraceOk`, `TraceErr`, `TraceEventBase`, `TraceSink`, `TraceContext`, `encodeTraceContext`, `decodeTraceContext`, `instrument`, `InstrumentOptions`, `traced`, `TracedOptions`, `startSpan`, `SpanOptions`, `Span`, `activeTrace`, `sampleTrace`, `recordGauge`, `GaugeOptions`                                                                 | Emitting spans; carrying a trace across a worker; head-based sampling.; gauge samples           |
| `buffer.ts`        | `createTraceBuffer`, `TraceBuffer`                                                                                                                                                                                                                                                                                                                            | A bounded ring-buffer sink and its read views.                                                  |
| `critical-path.ts` | `criticalPath`, `CriticalPath`, `CriticalPathStep`                                                                                                                                                                                                                                                                                                            | The chain of spans that set a trace's latency, with each step's on-path run segments.           |
| `histogram.ts`     | `createLatencyHistogram`, `LatencyHistogram`, `HistogramSnapshot`, `histogramPercentile`, `LATENCY_BUCKET_BOUNDS_MS`, `createTraceAggregator`, `TraceAggregator`, `TraceAggregatorOptions`, `OpStats`                                                                                                                                                         | Fixed-bucket latency histograms per boundary + op (run and queue time) and a batch export seam. |
| `performance.ts`   | `withPerformanceMeasures`, `PerformanceMeasureOptions`, `PerformanceMeasurer`, `TraceMeasureDetail`, `observeMainThread`, `MainThreadOptions`, `MainThreadObserver`, `MainThreadObserverConstructor`, `MainThreadEntry`, `MAIN_THREAD_BOUNDARY`                                                                                                               | Spans as `performance.measure` entries; longtask and event-timing entries as trace events.      |
| `resource.ts`      | `resourceUsage`, `ResourceUsage`, `ResourceUsageOptions`                                                                                                                                                                                                                                                                                                      | Utilization, saturation and errors per resource (USE method).                                   |
| `cpu.ts`           | `cpuSplit`, `StepCpuSplit`, `CpuProfile`, `CpuSample`, `CpuFrame`, `fromV8CpuProfile`, `V8CpuProfile`, `fromJsSelfProfile`, `JsSelfProfile`, `toSpeedscope`, `SpeedscopeOptions`, `SpeedscopeFile`, `SpeedscopeFrame`, `createSourceMapResolver`, `SourceMapV3`, `LoadedSourceMap`, `SourceLocation`, `ResolveLocation`, `toCollapsedStacks`, `ProfileWindow` | CPU vs. non-CPU time per critical-path step; flame-graph export of on-CPU samples.              |

There is no `/internal` seam — everything `src/index.ts` re-exports is meant for direct external
use. Unlike `@statebloom/core`, this package's `package.json` declares only `main`/`types` and no
`exports` map; it has exactly one public entry point and no subpath surface to route, so the
missing map does not change the public API.

## Public exports, at minimum

- **`redact(value: unknown, options?: RedactOptions): Redacted`** — strips user
  content from arbitrary params before they can reach a trace event, replacing every string with a
  `'‹str›'` tag and every number and bigint with `'‹num›'`, while preserving booleans and
  object/array _structure_ (up to 50 array entries, 4 levels of nesting; a typed array becomes
  `'‹bin›'`). A number stays only when it is a direct member of the params, is named `changes`,
  `count`, `deltas`, `end`, `limit`, `offset` or `start`, and is an integer from 0 to 10,000,000.
  An object key stays when it is a plain identifier (it starts with a letter, `_` or `$`, holds only
  letters, digits, `_`, `$` and `-`, and has at most 64 characters). Every other key becomes
  `'‹key 1›'`, `'‹key 2›'` and so on. A name or token that looks like an identifier is kept, so
  never key a params map by user data. A short number under one of the seven names is kept too.
  The `Redacted` brand makes this unforgeable: nothing can be placed into a `TraceEventBase.params`
  field without having gone through `redact()` first (`src/redact.ts`). `{ numbers: 'tag' }` also
  tags the numbers the default keeps, and `{ booleans: 'tag' }` replaces booleans with
  `'‹bool›'`, for user payloads such as an intent `change`; the kernel's inspection snapshot uses
  both there. `{ numbers: 'keep' }` keeps every number, only for values that are not user data;
  `observeMainThread` uses it for the durations the browser measured. Array lengths, value types
  and `null` stay visible with every option. A
  traced error is summarized without its message text, because an unquoted value in a message cannot
  be told apart from its wording. The summary has the name of the error's class, never the `name` or
  `code` set on the object, and `Thrown` for anything that is no `Error`. A thrown domain error
  (`queryError(...)` of `@statebloom/core`) is a plain record, which another object can look like, so
  only its `kind` is kept, when it is one of the taxonomy's.
- **`SpanError(kind, message, cause?)`** — the one error whose message a trace keeps. Throw it in a
  traced function, or give it to `Span.fail`. The message must be fixed text naming no user data; raw
  exception text goes in `cause`, which the summary drops.
- **`TraceEvent` (`TraceOk | TraceErr`), `TraceErr`, `TraceOk`** — the discriminated trace-event
  union (`ok: true | false`) `instrument`/`traced` emit to a `TraceSink`. Re-exported through
  `@statebloom/store`'s own public `index.ts`
  (`export type { TraceErr, TraceEvent, TraceOk } from '@statebloom/observe';`,
  `packages/store/src/index.ts`) — a kernel consumer can import these three types from
  `@statebloom/store` directly without depending on `@statebloom/observe` itself.
- **`criticalPath(events, traceId): CriticalPath | undefined`**, also `TraceBuffer.criticalPath(traceId)`
  (`CriticalPath`, `CriticalPathStep`) — the spans on the longest dependency chain of one trace, with each span's
  own `selfMs`, its `queuedMs` wait, and its `share` of `totalMs`; time with no covering span is reported as
  `untracedMs`. Where two sibling spans overlap, the one that ends last owns the overlap and the earlier one keeps
  only the part before it. A span whose parent is missing counts as a root.
- **`TraceContext`, `encodeTraceContext`, `decodeTraceContext`** — the trace id and span id of one span, handed to the
  traced function so work it starts can name it as parent; the encode/decode pair carries it across a worker boundary.
  An id is letters, digits and `_`, or a UUID; `decodeTraceContext` returns `undefined` for a context with any other.
- **Sampling.** `instrument`/`traced`/`startSpan` record every span when `enabled` (the default
  outside production). Otherwise they record a trace when `sampleTrace(traceId, sampleRate)` holds:
  a pure function of the trace id, so every span of a trace, in every realm configured with the
  same rate, decides the same way and a sampled trace is never partial. An unsampled span still
  hands its trace's context to its children. With `enabled: false` and `sampleRate` 0, the off path
  is one comparison and nothing is allocated.
- **`startSpan(boundary, op, params, sink, options)`** — opens a span synchronously and returns
  `{ context, recording, end(count?), fail(thrown) }`, or `undefined` when tracing is fully off.
  `measureBudget` (`@statebloom/view/latency-budget`) takes it through its `span` option, so a budget report
  carries the trace id of the run it measured.
  A sink that throws while a span ends or a gauge is recorded does not fail the traced operation:
  its error is rethrown from a microtask, so it is reported as an uncaught error.
- **`activeTrace()`** — the `{ sink, options }` of the recorded `traced()` span the caller runs inside
  synchronously, for `startSpan`; `undefined` otherwise, including when tracing is off. It lets work a
  traced op schedules (a view's render) open child spans later, with the wait as `queuedMs`, without the
  op passing a context down.
- **`createTraceAggregator({ export?, batchSize?, maxKeys? })`** — a sink that keeps a
  fixed-bucket histogram of run time and one of queue time per boundary + op, readable as
  `percentile(boundary, op, p, 'run' | 'queue')`. Buckets are log-linear (8 per power of two, from
  1/16 ms to 2^17 ms), so a percentile is within 12.5% of the recorded value. At most `maxKeys`
  keys (default 256); further keys share one `'‹other›'` key. `export` receives the redacted events
  in batches of `batchSize` (default 100) and on `flush()`; without it no event is kept. A gauge
  sample goes to `export` too, but is not an op and gets no key.
- **`withPerformanceMeasures(sink, options?)`** — writes every event as
  `performance.measure('<boundary>:<op>')` over its run time (plus `'<boundary>:<op> queued'` over
  its wait), with `{ traceId, spanId, parentSpanId?, ok }` as `detail`, so a Chrome performance
  recording shows traced actions as named measures. Each measure is cleared from the timeline
  buffer right after it is written unless `retainEntries` is set. Without `performance.measure` it
  returns `sink` unchanged.
- **`observeMainThread(sink, options?)`** — feeds longtask entries (each once as
  `main-thread:longtask` run time, and as a `main-thread:blocked:longtask` wait step inside every
  trace whose span overlapped it) and event-timing entries (`main-thread:event:<type>`, input delay
  as `queuedMs`) into `sink`. Pass the returned `sink` to the tracers. Without `PerformanceObserver`
  support for longtask or event timing (Node, workers, older browsers) it returns `sink` unchanged.
- **`resourceUsage(events, { from?, to?, resources? })`** — utilization (busy time / window),
  saturation (wait time, maximum and mean ops waiting) and errors by kind per resource, where a
  resource is a set of boundary labels. `src/resource.ts` defines utilization, saturation and
  errors for a resource. Only spans recorded with `enqueuedAt` carry a wait; in
  `@statebloom/store`, `withTracing` records one for the store worker's request queue and the
  write-path coordinator for the intent queue. Work still waiting has no span, so a resource's gauge
  samples add `queueLength` (its latest value at the window's end) and `maxQueueLength`.
- **`recordGauge(boundary, op, value, sink, options?)`** — one sample of a gauge, such as a queue's
  length: an ok event with `gauge` set, `durationMs` 0 and a trace of its own, which
  `resourceUsage` reads as queue length rather than as an op. Gated and sampled like `startSpan`.
- **`cpuSplit(path, profile)`** — maps profiler samples (`fromV8CpuProfile` for Node `--cpu-prof`
  or inspector profiles, `fromJsSelfProfile` for the browser JS Self-Profiling API) onto each
  critical-path step's run segments: `cpuMs` is sampled CPU time, `offCpuMs` is `selfMs - cpuMs`.
  `offCpuMs` is an approximation (JS cannot sample off-CPU time): idle, awaiting I/O, a worker or a
  timer, or running untraced work. A profile covers one thread; steps it does not cover report
  `undefined`. `toSpeedscope` and `toCollapsedStacks` export the on-CPU samples for
  speedscope.app or flamegraph.pl. Platform limits are listed in `src/cpu.ts`.
- **`toSpeedscope(profile, { root?, resolveLocation?, omitFrame?, from?, to?, name? })`** — names
  each frame by its function (`(anonymous)` when unnamed) and puts its location in the frame's
  `file`, `line` and `col`, with `root` (a path or `file:` URL, e.g. the repository root) removed
  from the front of `file`. `resolveLocation: createSourceMapResolver(load)` moves each location to its
  original source through the script's source map; `load(scriptUrl)` returns the map (read from
  disk, fetched, or taken from the inspector's `Debugger.scriptParsed`), as this package does no
  I/O. `omitFrame` leaves out the frames of the code that captured the profile, and the samples
  spent in it. `toCollapsedStacks` keeps the `name url:line` labels.

## Role in the five-unit publish closure

`@statebloom/observe` is one of the five units of the v0.1 publish closure, alongside `@statebloom/core`,
`@statebloom/boundaries`, `@statebloom/view`, and `@statebloom/store`.
`@statebloom/store` uses `redact` at runtime (`src/inspect.ts`) and re-exports this package's
trace types publicly (see above), so `@statebloom/observe` must be an independently npm-resolvable
package — inlining it into `@statebloom/store` would duplicate its code for anyone who also
depends on it directly. It is deliberately small and dependency-light: no heavy
transitive deps, so pulling it in costs an adopter almost nothing.

## The 2-dependency external contract

- **`@statebloom/core`** (runtime `dependencies`) — `trace.ts`'s `toErrorSummary` folds a thrown value
  into the same closed domain-error taxonomy `@statebloom/core` defines (`isDomainError`, the
  `ErrorSummary` type), so a traced error event is always a structured summary,
  never a raw stack trace, a raw exception message or an arbitrary thrown value.
- **`@statebloom/boundaries`** (runtime `dependencies`; type-only in the JS, but the published
  `.d.ts` imports it) — `trace.ts`'s `instrument()` takes and returns a
  `ProjectionSource<Params, Row>` so a projection source can be wrapped transparently. Imported via `import type`, so nothing
  from `@statebloom/boundaries` reaches this package's compiled runtime output; it exists purely so
  `instrument()`'s signature type-checks against the real boundary contract.

No sync engine, query builder, template library, or transport dependency of any kind — `redact()`
and `createTraceBuffer()` in particular have zero dependencies at all.

## What this package does _not_ do

- **No transport of trace events anywhere.** `TraceSink` is a plain callback the consumer supplies
  (e.g. `@statebloom/store`'s dev inspector, or `createTraceBuffer`'s in-memory ring buffer),
  and `createTraceAggregator`'s `export` hands batches to a consumer callback — this package never
  logs, persists, or ships an event over the network itself.
- **No configurable allowlist or denylist by field name.** `redact()` strips every string
  unconditionally. The seven number names it keeps are fixed, and no option adds to them
  (`src/redact.ts`).
- **No production-default tracing.** `instrument()`/`traced()`/`startSpan()` are dev-gated by
  default (`NODE_ENV` is not `production`, read from the bare `process.env.NODE_ENV` expression that bundlers
  replace at build time, so a production browser/worker bundle with no `process` global is still
  production). A self-hosted, unbundled copy on a host with no `process` cannot say that it is in
  development, so it does not trace by default either; esm.sh serves a production build unless the
  URL has `?dev`. Production traces only when a caller explicitly opts in via
  `sampleRate` — the package never assumes unconditional prod tracing is safe.
- **No CPU sampling of its own.** `cpuSplit` reads a profile the caller recorded; nothing here
  starts a profiler or samples off-CPU time.

## Maturity

Pre-publish. Version `0.1.0` and `private: true`; it is not published to any npm registry under any
name.
Exercised by the `src/*.test.ts` files beside each module. It is consumed by
`@statebloom/store`'s `src/inspect.ts`, and the shape has not been
through a public breaking-change cycle. Treat every export as subject to change without a
deprecation window until the package is actually published under `@statebloom/*`.
