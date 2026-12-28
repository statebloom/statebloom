// ADR-0006: the Reactive Controller protocol, a named, composable reuse primitive for the owned
// view layer. StateBloom adopts Lit's Reactive Controller interface pair structurally (same member
// names, so a Lit `ReactiveController` works with this host and these controllers work inside a
// `LitElement`) without a LitElement runtime dependency. Rendering is driven through this package's
// own scheduler (`requestUpdate`), not Lit's property-based updates.
//
// The split: a host owns the render loop and the lifecycle edges (connect/disconnect); a controller
// owns one slice of stateful behavior (a reader subscription, a projection binding, a grid) acquired
// in `hostConnected` and released in `hostDisconnected`. Behavior composition is "attach N
// controllers to a host" instead of hand-wiring the lifecycle in each `mount*` function.
//
// `MountHost` (below) is the headless host adapter for non-element mounts: it fans the lifecycle
// edges out to its controllers and coalesces `requestUpdate()` through an injectable scheduler. The
// default scheduler is synchronous, so a `mount*` function renders synchronously; rAF or microtask
// batching can be injected per host.

import { ControllerRegistry } from './controller-registry.js';
import { MountHostFlushLoopError } from './define-view-errors.js';
import { flushTracer } from './flush-trace.js';
import type { FlushTrace, RunCommit } from './flush-trace-types.js';
import type { Dispose } from './signals.js';

/** Drain-within-flush is by design (a render that requests another update settles in the same
 * flush); this caps the pathological case: two controllers whose `hostUpdate`/`hostUpdated` each
 * unconditionally request an update off state the other just wrote, ping-ponging `pendingFlush`
 * forever. Exceeding it throws `MountHostFlushLoopError` (`define-view-errors.ts`). */
const MAX_FLUSH_ITERATIONS = 100;

/**
 * One slice of stateful behavior attached to a {@link ReactiveControllerHost}. Member names match
 * Lit's for structural interop. All hooks are optional — a controller implements only the edges it
 * needs (e.g. a subscription controller only needs connect/disconnect).
 */
export interface ReactiveController {
  /** Host entered the document / was connected — acquire subscriptions, readers, listeners here. */
  hostConnected?(): void;
  /** Host left / was torn down — release everything acquired in {@link hostConnected}. */
  hostDisconnected?(): void;
  /** Before the host renders — derive/prepare state that the render reads. */
  hostUpdate?(): void;
  /** After the host renders — measure DOM, mount into freshly-rendered nodes, focus, etc. */
  hostUpdated?(): void;
}

/**
 * The render/lifecycle owner a {@link ReactiveController} attaches to. Member names match Lit's for
 * structural interop. `requestUpdate()` is the signals-driven analogue of Lit's — it schedules a
 * (coalesced) re-render; `updateComplete` resolves after the next flush (for tests/post-update work).
 */
export interface ReactiveControllerHost {
  addController(controller: ReactiveController): void;
  removeController(controller: ReactiveController): void;
  /** Schedule a (coalesced) re-render of the host. */
  requestUpdate(): void;
  /** Resolves after the next render flushes. */
  readonly updateComplete: Promise<boolean>;
}

/** Schedules a coalesced flush. Defaults to synchronous; inject a rAF/microtask variant per host. */
export type UpdateScheduler = (flush: () => void) => void;

/** Run the flush immediately, so a `mount*` function renders synchronously. */
const synchronousScheduler: UpdateScheduler = (flush) => flush();

/** Dev-only render-profiler attach hook. `null` in production and until a caller opts in via
 *  `installMountHostProfiler` (render-profiler.ts). When set, every newly-constructed {@link MountHost}
 *  calls it once at construction with itself, so the profiler can `addController` a metrics controller.
 *  Kept here (rather than `MountHost` importing render-profiler) so the profiler subtree tree-shakes
 *  from production: unset, the only cost is the single null-check in the constructor below. */
type MountHostProfilerHook = (host: MountHost) => void;
let mountHostProfilerHook: MountHostProfilerHook | null = null;

/** Install/clear the dev render-profiler attach hook. Internal seam: app code calls the
 *  public `installMountHostProfiler` (render-profiler.ts), which routes through here. Passing `null`
 *  restores the zero-cost default. Not surfaced on the package barrel. */
export function setMountHostProfilerHook(hook: MountHostProfilerHook | null): void {
  mountHostProfilerHook = hook;
}

/** Optional debug label for a {@link MountHost} instance. Without it, `MountHostFlushLoopError`
 * names no host. Useful when many `MountHost` instances exist across an app and a flush-loop error
 * needs to say which host looped, not just which controller types are attached to it. */
export interface MountHostOptions {
  /** Human-readable label for this host, surfaced via the {@link MountHost.name} dev-only accessor
   * and included in {@link MountHostFlushLoopError}'s message when set. */
  name?: string;
}

/**
 * A minimal, element-free {@link ReactiveControllerHost}. Owns the render loop and fans the lifecycle
 * edges out to its controllers. An imperative `mount*` façade creates one, `addController`s the
 * relevant controllers, `connect()`s, and returns `() => host.disconnect()`.
 *
 * Flush order matches Lit: `hostUpdate` (all controllers) → the host's `render` callback →
 * `hostUpdated` (all controllers). Teardown fans `hostDisconnected` in reverse attach order so a
 * controller added later (e.g. a grid layered over a reader) is released before the one it depends on.
 * A `disconnect()` from the render callback or an update hook ends the flush there: no further hook or
 * render runs, and `updateComplete` resolves `false`.
 *
 * ## Testing
 *
 * The recommended pattern for unit-testing a {@link ReactiveController} in isolation (no DOM, no
 * `mount*` façade) is to drive its host directly:
 *
 * ```ts
 * const host = new MountHost(() => {}); // a no-op render — the controller is the thing under test
 * const ctrl = new MyController(host, ...injectedDependencies);
 * host.connect(); // fires hostConnected on every attached controller, then the first flush
 * // ...mutate injected signals/fakes, assert on `ctrl`'s public surface...
 * host.disconnect(); // fires hostDisconnected — asserts teardown released everything
 * ```
 *
 * `connect()`/`disconnect()` are public, so callers can drive a controller directly without
 * mounting DOM. Combine with an injected fake for whatever the controller depends on (a `Signal`, a
 * projection source) so the controller's test proves it carries no assumption about concrete
 * singleton types.
 *
 * Because the default {@link UpdateScheduler} is synchronous, `requestUpdate()` (and so `connect()`)
 * already renders before returning — most tests need nothing beyond the snippet above. Reach for
 * {@link MountHost.flush} only when a host is configured with an injected async/rAF scheduler and a
 * test needs to force a still-pending render synchronously rather than await the real scheduler tick.
 */
export class MountHost implements ReactiveControllerHost {
  private readonly registry = new ControllerRegistry();
  /** True while `connect()` fans `hostConnected` out: an update requested then waits for the first
   * flush, so that no controller gets an update hook before its `hostConnected`. */
  private connecting = false;
  /** Guards against re-entrant flushes (a controller requesting an update mid-flush). */
  private flushing = false;
  /** Set when a controller requests an update while mid-flush; drained by the flush loop. */
  private pendingFlush = false;
  private updateScheduled = false;
  /** The trace the pending update was requested from; set only while tracing (`flush-trace.ts`). */
  private trace: FlushTrace | undefined;
  private resolveUpdate: ((value: boolean) => void) | null = null;
  private pendingComplete: Promise<boolean> = Promise.resolve(true);
  /** This host's optional debug label; see {@link MountHostOptions.name}. */
  private readonly debugName: string | undefined;

  /**
   * @param render   Called once per flush, between `hostUpdate` and `hostUpdated`. This is where the
   *                 host pushes its view state (e.g. the element's options).
   * @param schedule Coalesces `requestUpdate()` into a flush. Defaults to synchronous.
   * @param options  Optional debug label, included in {@link MountHostFlushLoopError}.
   */
  constructor(
    private readonly render: () => void,
    private readonly schedule: UpdateScheduler = synchronousScheduler,
    options?: MountHostOptions
  ) {
    this.debugName = options?.name;
    // Dev-only opt-in: when a render profiler is installed, let it attach a metrics controller to
    // this host. A single null-check in production (hook unset), with no flush-path change.
    mountHostProfilerHook?.(this);
  }

  get updateComplete(): Promise<boolean> {
    return this.pendingComplete;
  }

  /** Dev-only accessor for this host's debug label (undefined if none was given) — for devtools/
   * diagnostics use, mirroring `signals.ts`'s `getNodeName` seam; the render/schedule/controller
   * internals stay private. */
  get name(): string | undefined {
    return this.debugName;
  }

  addController(controller: ReactiveController): void {
    // A controller added after the host is already connected still gets its acquire edge.
    this.registry.add(controller);
  }

  /**
   * Unlike Lit's controller set (a passive tracker), MountHost owns the mount lifecycle: a
   * controller removed while connected must release now, or its reader subscriptions/listeners
   * leak for the rest of the host's lifetime with nothing left tracking them.
   */
  removeController(controller: ReactiveController): void {
    this.registry.remove(controller);
  }

  /** Fan `hostConnected` to every controller, then schedule the first render, which also serves the
   * updates requested meanwhile. Idempotent. */
  connect(): void {
    if (this.registry.connected) return;
    this.connecting = true;
    try {
      this.registry.connect();
    } finally {
      this.connecting = false;
      // The first render must still happen even if one controller's acquire failed — the others
      // that did acquire should still see their host render, not be starved by a sibling's error.
      this.requestUpdate();
    }
  }

  /** Fan `hostDisconnected` to every controller in reverse attach order. Idempotent. */
  disconnect(): void {
    if (!this.registry.connected) return;
    this.updateScheduled = false;
    this.trace = undefined;
    this.pendingFlush = false;
    // A flush may already be scheduled (e.g. an async/rAF scheduler) and never run now that
    // `updateScheduled` is false — `flush()` would early-return without settling `resolveUpdate`,
    // leaving `updateComplete` hanging forever. Settle it here with `false` (Lit's convention: the
    // update did not complete cleanly) so callers awaiting it are never stuck.
    const resolve = this.resolveUpdate;
    this.resolveUpdate = null;
    resolve?.(false);
    this.registry.disconnect();
  }

  requestUpdate(): void {
    // A straggler callback (in-flight reader emission, queued microtask, mid-dispatch signal
    // notification) can call this after `disconnect()` released the controllers and the caller's
    // container. Rendering here would touch torn-down state — no-op, and settle `updateComplete`
    // immediately (`false`, same convention as disconnect's own settle) rather than falling through
    // to the promise-construction branch below, which would create a pending promise nothing resolves.
    if (!this.registry.connected) {
      this.pendingComplete = Promise.resolve(false);
      return;
    }
    if (!this.resolveUpdate) {
      this.pendingComplete = new Promise<boolean>((resolve) => {
        this.resolveUpdate = resolve;
      });
    }
    if (this.connecting) return; // `connect()` requests the first render itself
    // A controller (e.g. a projection binding whose effect fires synchronously during the render, or
    // a store effect) that requests an update while the host is mid-flush must not be dropped. Mark
    // the flush dirty so the current flush loops once more after the render settles; otherwise
    // `updateScheduled` would be left stuck with no scheduled flush and every subsequent external
    // `requestUpdate` (a reader emitting) would be coalesced away and silently lost.
    if (this.flushing) {
      this.pendingFlush = true;
      return;
    }
    if (this.updateScheduled) return;
    this.updateScheduled = true;
    // Dev only (`flushTracer` is `undefined` in production): remember the trace this update was
    // requested from, if any, so the flush that runs later joins it.
    if (flushTracer !== undefined) this.trace = flushTracer.capture();
    this.schedule(() => this.flush());
  }

  /**
   * Run a pending flush now, synchronously. This is the same routine every `requestUpdate()`
   * eventually calls through `schedule`; it is public so a test can force it directly instead of
   * depending on an implementation detail (that the default scheduler is synchronous) or on an
   * injected scheduler ever actually ticking.
   *
   * Use this when a test needs to observe a completed render after driving state a controller reacts
   * to without going through the default synchronous path, e.g. a host built with an injected
   * async/rAF {@link UpdateScheduler} (ADR-0006 §1), where `requestUpdate()` schedules
   * work that this host's `schedule` hasn't run yet. Calling this forces that pending work through
   * immediately, without needing to invoke the scheduler's captured callback (a test-harness detail)
   * or `await updateComplete` (which still needs the real scheduler to tick).
   *
   * A no-op when nothing is pending — in particular, under the default synchronous scheduler,
   * `requestUpdate()` (and therefore `connect()`, and any controller/effect that calls it) has
   * already flushed by the time it returns, so there is nothing left here to force; call this only
   * when you know (or want to guard against) a deferred scheduler leaving work unflushed.
   */
  flush(): void {
    // Defense in depth: `requestUpdate()` already guards against post-disconnect calls, but a
    // scheduler (rAF/microtask) can hold a `flush` callback queued from before disconnect ran.
    if (!this.registry.connected) return;
    if (this.flushing) return;
    if (!this.updateScheduled && !this.pendingFlush) return;
    this.updateScheduled = false;
    const trace = this.trace;
    this.trace = undefined;
    this.flushing = true;
    // As in defineView's `commitRender()`: `updateComplete` must resolve `false` when the
    // render/hook loop below throws, not `true`. Stays `false` unless the loop below completes
    // normally; a throw (including the MAX_FLUSH_ITERATIONS guard) leaves it `false`.
    let committed = false;
    try {
      if (trace === undefined || flushTracer === undefined) this.drain(undefined);
      else flushTracer.run(trace, {}, (runCommit) => this.drain(runCommit));
      committed = true;
    } finally {
      this.flushing = false;
      const resolve = this.resolveUpdate;
      this.resolveUpdate = null;
      resolve?.(committed);
    }
  }

  /** The flush loop. `runCommit` wraps the host's `render` as a span when the flush is traced. */
  private drain(runCommit: RunCommit | undefined): void {
    // Drain re-entrant updates synchronously: a render that triggers another `requestUpdate`
    // (an immediately-firing projection binding) settles within this flush, so it re-renders with
    // the derived state rather than deferring.
    let iterations = 0;
    do {
      if (++iterations > MAX_FLUSH_ITERATIONS) {
        this.pendingFlush = false;
        const names = this.registry.names();
        // Without a `debugName` the message names no host ("MountHost flush did not settle…").
        const label = this.debugName === undefined ? '' : `"${this.debugName}" `;
        throw new MountHostFlushLoopError(
          `MountHost ${label}flush did not settle after ${MAX_FLUSH_ITERATIONS} re-entrant iterations ` +
            `(controllers: ${names}). A controller's hostUpdate/hostUpdated is likely calling ` +
            `requestUpdate() unconditionally instead of in response to an actual state change.`
        );
      }
      this.pendingFlush = false;
      // Not isolated (unlike connect/disconnect): a throwing update hook aborts the flush and
      // propagates to the caller.
      this.registry.runUnisolated('hostUpdate');
      // A hook or the render can disconnect the host; `disconnect()` has settled `updateComplete`.
      if (!this.registry.connected) return;
      if (runCommit === undefined) this.render();
      else runCommit(() => this.render());
      // Stops by itself when the render disconnected the host.
      this.registry.runUnisolated('hostUpdated');
    } while (this.pendingFlush);
  }
}

/** A teardown for symmetry with {@link Dispose} — controllers release via their `hostDisconnected`. */
export type ControllerDispose = Dispose;
