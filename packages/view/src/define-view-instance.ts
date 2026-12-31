// What the modules of a `defineView` element share about one instance: its state and internal methods, and how a
// teardown runs all of its stages. `define-view-element.ts` makes the class and its lifecycle,
// `define-view-hot-steps.ts` swaps a live instance in development.
import type { AriaDefaults } from './aria-defaults.js';
import type { ControllerRegistry } from './controller-registry.js';
import type { CustomStates } from './custom-states.js';
import type {
  DefineViewHost,
  InputAccessors,
  Renderable,
  ViewCssStates,
  ViewEvents,
  ViewProperties,
  ViewProps,
} from './define-view-types.js';
import type { RunCommit } from './flush-trace-types.js';
import type { Dispose, Signal } from './signals.js';

/** The instance state and internal methods that do not depend on the type of the definition. */
export interface ViewInstance extends HTMLElement {
  /** See {@link DefineViewHost.ariaDefaults}. */
  readonly ariaDefaults: AriaDefaults;
  /**
   * The element's ARIA-default writer, created on first use (see `viewAriaDefaults`). It owns the
   * element's single `ElementInternals` handle; `cssStateWriter` borrows it. Both writers stay
   * `undefined`, and no handle is attached, for the whole lifetime of an element whose definition
   * declares no `cssStates` and whose `state()` never touches `host.ariaDefaults`.
   */
  ariaDefaultsWriter: AriaDefaults | undefined;
  /**
   * The one-time captured light-DOM children backing `inputAccessors.content`. `undefined` means
   * "not yet captured"; set once, on the first connect whose `state()` returns, with the same "set once,
   * survives disconnect/reconnect" guard shape as `viewState`. See the capture block in
   * `connectView` for the rationale. An array of the nodes is used instead of a `DocumentFragment`: lit-html
   * re-inserts live `Node` values on every commit, whereas a fragment is emptied by its first
   * insert, so a template that stops rendering `${content}` and renders it again would get nothing
   * back.
   */
  capturedContent: readonly Node[] | undefined;
  commitRender(runCommit?: RunCommit): void;
  /** Whether a commit is already scheduled. With `latestTemplate`, the coalescing point: N rapid
   * writes recompute the template N times but schedule at most once. */
  commitScheduled: boolean;
  /** Gates post-disconnect stragglers. */
  connected: boolean;
  /** The attached reactive controllers, fanned the lifecycle edges. */
  readonly controllers: ControllerRegistry;
  /** The declared-CSS-state writer, created on first use; borrows `ariaDefaultsWriter`'s handle
   * (see `viewCssStates`). */
  cssStateWriter: CustomStates | undefined;
  /** The per-connection render effect's disposer (unlike `viewState`, which survives a reconnect). */
  disposeEffect: Dispose | undefined;
  /**
   * Component-owned lifecycle cleanup: everything `state()` registers via `host.addDisposer(...)`, and
   * the dispose of each effect it creates (`ownEffects`).
   * `disposersRan` is true from the moment this element's terminal teardown runs them, after a real
   * disconnect that no reconnect follows within the same microtask (see `scheduleTerminalTeardown`
   * and the design comment above `addViewDisposer` for the ownership-interval semantics), until the
   * element connects again: every connect opens a new ownership interval (`connectView`), so a
   * disposer registered from then on waits for the next removal. A live HMR swap
   * (`teardownGeneration`) runs a generation's disposers without setting it, since that swap is not
   * the element's terminal teardown.
   */
  readonly disposers: Dispose[];
  /** See `disposers`. */
  disposersRan: boolean;
  /**
   * Re-entrancy guard for the render drain, the `defineView` counterpart of MountHost's
   * `flushing`/`pendingFlush` pair. `flushing` is true only for the duration of the effect body's
   * drain loop; a controller that calls `requestUpdate()` from `hostUpdate`/`hostUpdated` while it
   * is set records the request on `pendingRerender` (instead of writing `renderTick`) so the loop
   * drains it in place. Under the synchronous scheduler this is what averts the crash:
   * `commitRender` (and so `hostUpdated`) runs inside the effect run, so a `renderTick.set` there
   * would be the effect writing a signal it reads, and the signals re-entrancy guard
   * (`ReactiveCycleError`) would throw. Under an async scheduler `hostUpdated` runs later, in the
   * scheduler callback, with `flushing === false`, so its `requestUpdate()` falls through to
   * `renderTick.set` and schedules an ordinary follow-up render.
   */
  flushing: boolean;
  /**
   * `latestTemplate` is `Renderable`, which includes `undefined` as a real, author-returned value
   * ("render nothing", e.g. a conditional empty root), not just its own pre-first-render default.
   * `hasLatestTemplate` is therefore a separate boolean tracking "has `template()` been evaluated
   * at least once", independent of what that evaluation returned. Never use `latestTemplate ===
   * undefined` as that signal: it cannot distinguish "nothing computed yet" from "a template
   * computed to undefined", so the commit guard would skip a real `render(undefined, this)` call
   * and leave stale, previously rendered DOM on screen.
   */
  hasLatestTemplate: boolean;
  /** The latest computed template awaiting a DOM commit; see `hasLatestTemplate`. */
  latestTemplate: Renderable;
  /** See `flushing`. */
  pendingRerender: boolean;
  /** Per-instance backing signals for every declared input (`props` and `properties`), read and
   * written by the input accessors on the class prototype; see `inputAccessors`. */
  readonly propSignals: Map<string, Signal<unknown>>;
  /** The force-render channel `requestUpdate()` bumps; the render effect reads it unconditionally.
   * */
  readonly renderTick: Signal<number>;
  /**
   * Resolves the current `updatePromise`, when one is open. Only `requestUpdate()` opens one (an
   * ordinary template-read signal write is not tied to `updateComplete`); the deferred commit
   * settles it once the scheduler flushes.
   */
  resolveUpdate: ((value: boolean) => void) | undefined;
  runDisposers(): void;
  scheduleCommit(): void;
  /** `updateComplete`'s value. */
  updatePromise: Promise<boolean>;
}

/** The generated element, as the lifecycle functions see it. */
export interface ViewElement<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>
  extends DefineViewHost<E, C>, ViewInstance {
  readonly ariaDefaults: AriaDefaults;
  deriveState(): S;
  /**
   * The read-only accessor object handed to `state()`/`template()`, backed by `propSignals`.
   * Created in the constructor so a property/attribute written before connect (the custom-element
   * upgrade case) already has a signal to land in, read on first render.
   */
  readonly inputAccessors: InputAccessors<P, R>;
  /** Returns whether the first run rendered; see `installRenderEffect`. */
  installRenderEffect(state: S): boolean;
  /**
   * Created lazily on first connect and kept across disconnect/reconnect so state survives a move in
   * the DOM tree; the render effect, by contrast, is per-connection. May legitimately be `undefined`
   * (`state()` returning nothing): whether it was derived is `stateDerived`'s answer.
   */
  viewState: S | undefined;
}

/**
 * Run one teardown stage, recording (instead of propagating) its throw so the stages after it still
 * run. Paired with {@link rethrowTeardownErrors}, called once every stage has had its turn. Shared
 * by the real disconnect and the HMR `teardown` so both follow the same all-stages-run rule.
 */
export function isolateTeardownStage(errors: unknown[], stage: () => void): void {
  try {
    stage();
  } catch (err) {
    errors.push(err);
  }
}

/** Rethrow what {@link isolateTeardownStage} collected: the lone error as-is, several aggregated.
 * */
export function rethrowTeardownErrors(errors: readonly unknown[], phase: string): void {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, `${errors.length} teardown stage(s) threw during ${phase}`);
  }
}
