// Dev render profiler: a per-host render-count and frame-time meter, built on the Reactive
// Controller protocol's `hostUpdate`/`hostUpdated` edges (reactive-controller.ts) and the
// latency-budget module's time source (`performance.now`, latency-budget.ts). Where React developers
// use React DevTools' Profiler flamegraph, StateBloom's measurement point is the `MountHost` flush:
// a `RenderProfilerController` records `now()` in `hostUpdate` (before the render callback) and the
// elapsed span in `hostUpdated` (after it), which is one host's per-flush update duration.
//
// Design constraints:
//   * Pure with no import-time side effects (as latency-budget.ts; `sideEffects:false` in
//     package.json). Nothing runs until a caller invokes `installMountHostProfiler`.
//   * Tree-shakes completely from production. `MountHost` does not import this module; it reads a
//     nullable hook (set by `installMountHostProfiler` via `setMountHostProfilerHook`) and, when
//     unset, does a single null-check at construction. An app calls `installMountHostProfiler` only
//     behind `import.meta.env.DEV`, so in a production bundle this whole file (the controller, the
//     registry, the class) drops out of the graph.
//
// Metrics are keyed by `MountHost.name`, so a named host reads as `projectBoard` rather than an
// opaque synthetic label.
import type { Dispose } from './signals.js';
import { setMountHostProfilerHook, type ReactiveController } from './reactive-controller.js';
import type { RenderCause } from './render-cause.js';

// ---------------------------------------------------------------------------------------------------
// Render-metrics registry
// ---------------------------------------------------------------------------------------------------

/** One host's aggregated render metrics. `frame time` here is the per-flush update duration — the
 *  wall-clock span from `hostUpdate` (before the render callback) to `hostUpdated` (after it) for a
 *  single {@link MountHost} flush (no browser paint/compositor frame is involved). */
export interface RenderStat {
  /** The mean flush update duration over `count` flushes, in milliseconds. */
  readonly avgMs: number;
  /** How many flushes this host has rendered since the last {@link resetRenderStats}. */
  readonly count: number;
  /** Why the host rendered last: the signals of a batch, an input, a context, `requestUpdate()` or its
   *  connect. For several elements of one name, the last one that rendered. Empty when the caller of
   *  {@link recordRender} gave none. */
  readonly lastCauses: readonly RenderCause[];
  /** The most recent flush's update duration, in milliseconds. */
  readonly lastMs: number;
  /** The slowest single flush update duration observed, in milliseconds. */
  readonly maxMs: number;
  /** The host's {@link MountHost.name}, or a synthetic `unnamed-host-N` fallback. */
  readonly name: string;
}

interface HostAccumulator {
  count: number;
  lastCauses: readonly RenderCause[];
  lastMs: number;
  maxMs: number;
  totalMs: number;
}

const accumulators = new Map<string, HostAccumulator>();
const listeners = new Set<(stats: readonly RenderStat[]) => void>();
let notifyQueued = false;

/** Round to 3 decimals so the HUD renders a stable, readable number rather than a float tail. */
function round(ms: number): number {
  return Math.round(ms * 1000) / 1000;
}

function snapshot(): readonly RenderStat[] {
  const out: RenderStat[] = [];
  for (const [name, acc] of accumulators) {
    out.push({
      name,
      count: acc.count,
      lastCauses: acc.lastCauses,
      lastMs: round(acc.lastMs),
      avgMs: round(acc.totalMs / acc.count),
      maxMs: round(acc.maxMs),
    });
  }
  return out;
}

/**
 * Record one flush's update duration for a host. Called by {@link RenderProfilerController} per
 * flush, but exported so a caller can feed metrics from another measurement point (e.g. a manual
 * `measureBudget` span) into the same HUD. `causes` says why it rendered. Notifies every {@link subscribeRenderStats} listener, once
 * per microtask turn however many renders were recorded in it.
 */
export function recordRender(
  name: string,
  durationMs: number,
  causes: readonly RenderCause[] = []
): void {
  const existing = accumulators.get(name);
  if (existing) {
    existing.count += 1;
    existing.totalMs += durationMs;
    existing.lastMs = durationMs;
    existing.lastCauses = causes;
    if (durationMs > existing.maxMs) existing.maxMs = durationMs;
  } else {
    accumulators.set(name, {
      count: 1,
      lastCauses: causes,
      totalMs: durationMs,
      lastMs: durationMs,
      maxMs: durationMs,
    });
  }
  scheduleNotify();
}

/** Notifies listeners once per microtask turn, however many renders were recorded in it, so a burst
 *  of renders (mounting N views) allocates one snapshot and drives one HUD render. */
function scheduleNotify(): void {
  if (notifyQueued || listeners.size === 0) return;
  notifyQueued = true;
  queueMicrotask(() => {
    notifyQueued = false;
    if (listeners.size === 0) return;
    const stats = snapshot();
    for (const listener of listeners) listener(stats);
  });
}

/** Current per-host render metrics, one {@link RenderStat} per host seen since the last reset. */
export function getRenderStats(): readonly RenderStat[] {
  return snapshot();
}

/**
 * Subscribe to render-metric changes — the HUD's data source. Fires after {@link recordRender} (or a
 * host's disconnect pruning its row), at most once per microtask turn, with the full current
 * snapshot. Returns an unsubscribe. Does NOT fire immediately on subscribe;
 * read {@link getRenderStats} for the initial paint.
 */
export function subscribeRenderStats(fn: (stats: readonly RenderStat[]) => void): Dispose {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Clear all accumulated metrics (keeps subscribers). For tests and a HUD "reset" affordance. */
export function resetRenderStats(): void {
  accumulators.clear();
}

// ---------------------------------------------------------------------------------------------------
// The controller
// ---------------------------------------------------------------------------------------------------

/** A host with an optional debug name. {@link MountHost} satisfies this via its `name` accessor
 *  without the controller depending on the concrete class. */
interface NamedHost {
  readonly name?: string | undefined;
}

/** Per-controller counter feeding the synthetic label for unnamed hosts, stable within a session so
 *  the same unnamed host keeps the same HUD row. Naming the host makes it unnecessary. */
let syntheticHostCounter = 0;

/** Options for {@link RenderProfilerController}. */
export interface RenderProfilerOptions {
  /** Injectable monotonic clock (ms). Defaults to `performance.now()`, matching the latency-budget
   *  module's time source. Tests inject a fake clock for determinism. */
  now?: () => number;
}

/**
 * A {@link ReactiveController} that times each of its host's flushes and reports the duration to the
 * render-metrics registry, keyed by the host's name. It records the start clock in
 * `hostUpdate` (before the host's render callback) and the elapsed span in `hostUpdated` (after it),
 * so the measured window is exactly the host's per-flush update work — the "frame time" the HUD
 * shows. Attach it to a host (directly, or automatically via {@link installMountHostProfiler}); it
 * adds no render or state of its own.
 */
export class RenderProfilerController implements ReactiveController {
  readonly #now: () => number;
  readonly #label: string;
  // An unnamed host owns its synthetic label; a named host's row is shared by name, so it stays.
  readonly #ownsLabel: boolean;
  /** A `MountHost` renders when it connects and when somebody asks. */
  #cause: 'connect' | 'request' = 'connect';
  #start = 0;

  constructor(host: NamedHost, options?: RenderProfilerOptions) {
    this.#now = options?.now ?? (() => performance.now());
    this.#ownsLabel = host.name === undefined;
    // not-ui-text: a row of the profiler
    this.#label = host.name ?? `unnamed-host-${(syntheticHostCounter += 1)}`;
  }

  hostUpdate(): void {
    this.#start = this.#now();
  }

  hostUpdated(): void {
    recordRender(this.#label, this.#now() - this.#start, [{ kind: this.#cause }]);
    this.#cause = 'request';
  }

  /** Drops the row of an unnamed host that left, so a page that mounts and removes many unnamed
   *  hosts does not grow the registry without bound. */
  hostDisconnected(): void {
    this.#cause = 'connect';
    if (this.#ownsLabel && accumulators.delete(this.#label)) scheduleNotify();
  }
}

// ---------------------------------------------------------------------------------------------------
// The dev-only install seam
// ---------------------------------------------------------------------------------------------------

/** A factory the install seam calls per newly-constructed {@link MountHost} to produce the controller
 *  to attach (or `null` to attach none for that host). Lets a caller customize the clock or skip
 *  certain hosts; the default factory attaches a plain {@link RenderProfilerController}. */
export type MountHostProfilerFactory = (host: NamedHost) => ReactiveController | null;

/**
 * Opt every subsequently-constructed {@link MountHost} into render profiling. Dev-only: call once at
 * app bootstrap behind `import.meta.env.DEV`, and the HUD (`<sb-render-hud>`) then reflects real
 * app hosts as they render.
 *
 *  - `installMountHostProfiler()` / `installMountHostProfiler(true)` — attach a default profiler.
 *  - `installMountHostProfiler(factory)` — attach a custom controller per host (inject a clock, or
 *    return `null` to skip a host).
 *  - `installMountHostProfiler(false)` — uninstall; hosts built afterward attach nothing.
 *
 * Because `MountHost` reads the hook this sets rather than importing this module, a build that
 * never calls this function (the production path) leaves the whole profiler subtree
 * tree-shakeable.
 */
export function installMountHostProfiler(install: boolean | MountHostProfilerFactory = true): void {
  if (install === false) {
    setMountHostProfilerHook(null);
    return;
  }
  const factory: MountHostProfilerFactory =
    typeof install === 'function' ? install : (host) => new RenderProfilerController(host);
  setMountHostProfilerHook((host) => {
    const controller = factory(host);
    if (controller) host.addController(controller);
  });
}
