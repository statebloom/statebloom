// Development only: how a hot update swaps the implementation of a `defineView` element that is on the page.
//
// `defineView` and the lifecycle in `define-view-element.ts` reach every step through {@link viewHotReload} and
// nothing else, so a production bundle has none of this module
// (`define-view-hmr.prod-bundle.node.test.ts`). `define-view-hmr.ts` drives the steps.
import { resolveViewDefinition, type ViewDefinition } from './define-view-definition.js';
import { hotReloadHook } from './define-view-hooks.js';
import {
  restoreStateSignals,
  snapshotStateSignals,
  stateSignalKeys,
} from './define-view-inspection.js';
import {
  isolateTeardownStage,
  rethrowTeardownErrors,
  type ViewInstance,
} from './define-view-instance.js';
import type {
  DefinedViewConstructor,
  DefineViewOptions,
  HotReloadInstanceControls,
  ViewCssStates,
  ViewEvents,
  ViewProperties,
  ViewProps,
} from './define-view-types.js';
import type { ReactiveController } from './reactive-controller.js';
import { untrack } from './signals.js';

/** An element whose state a hot swap replaces. */
interface HotElement extends ViewInstance {
  deriveState(): unknown;
  viewState: unknown;
}

/** The part of a definition that a hot swap changes. */
interface HotDefinition {
  readonly activeOptions: object;
}

/** Dev-only: maps a live `DefinedView` element to its HMR controls, so `disconnectedCallback` can
 * deregister it without an instance field (which would ship in production). Read and written only
 * by the HMR steps, which a production build compiles out (see `viewHotReload`), so it goes with
 * them. */
const hotControlsByInstance = new WeakMap<object, HotReloadInstanceControls>();

/** Dev-only: each definition's live-instance HMR controls, the set its registry entry swaps
 * (`DefineViewHotReloadRegistration.instances`). Kept off `ViewDefinition` so a production
 * definition carries no HMR field. Created on first use (see `hotInstancesOf`), and compiled out
 * with the HMR steps, like `hotControlsByInstance`. */
const hotInstancesByDefinition = new WeakMap<object, Set<HotReloadInstanceControls>>();

/** Dev-only: the options object each element's current `viewState` was derived from. A hot swap
 * repoints `activeOptions` but refreshes only the instances connected at that moment; comparing this
 * record with `activeOptions` on connect is how an element that was detached across a swap is found
 * (see `refreshStaleGeneration`). Written and read only by the HMR steps, so it is compiled out
 * with `hotControlsByInstance`. */
const stateGeneration = new WeakMap<object, object>();

/** Dev-only: the controllers each element's current `state()` attached (those it added to the
 * registry while it ran). A hot swap releases every controller but drops only these, so what was
 * attached from outside `state()` (before connect, by the instrumentation hook, by application code
 * calling `addController`) survives the swap and is re-acquired by the rebuild. Recorded and read
 * only by the HMR steps, so it is compiled out with `stateGeneration`. */
const stateControllers = new WeakMap<object, readonly ReactiveController[]>();

/**
 * Release one generation of an instance: dispose its render effect, release every controller, drop
 * the ones the generation's `state()` attached, and run and clear its registered disposers, so no
 * old implementation, listener or disposable outlives the swap. Controllers attached from outside
 * `state()` are released but stay registered: the next `controllers.connect()` (the rebuild's, or
 * the reconnect's) acquires them again, in their original relative order and ahead of the next
 * generation's `state()` controllers. Shared by a live swap (`registerHotControls`) and the connect
 * of an element a swap skipped while it was detached (`refreshStaleGeneration`), so both release a
 * generation the same way. Safe on an element that is already disconnected, or torn down already:
 * its effect is gone, its controllers were released by that disconnect or teardown (a release fires
 * once per acquire, so none is released twice), its `state()` controllers are already dropped, and
 * its disposers either ran in the terminal teardown or run here, once.
 *
 * Same as a real disconnect (minus the updateComplete settling and the terminal flag), with every
 * stage isolated as in `disconnectView`, so a throwing effect cleanup or controller
 * `hostDisconnected` cannot skip the dropping of the `state()` controllers or the disposers. The
 * error is rethrown after all of them ran: the HMR apply seam recovers a live swap's throw to a
 * full reload, and a connect surfaces it as any other connect error.
 */
function teardownGeneration(el: ViewInstance): void {
  el.connected = false;
  const errors: unknown[] = [];
  const disposeEffect = el.disposeEffect;
  el.disposeEffect = undefined;
  isolateTeardownStage(errors, () => disposeEffect?.());
  isolateTeardownStage(errors, () => el.controllers.disconnect());
  // Dropped after the release fan-out above, which reaches them too. A `state()` controller that
  // was removed since is no longer attached, so it is not put back.
  el.controllers.detach(stateControllers.get(el) ?? []);
  stateControllers.delete(el);
  // Run and clear this generation's registered disposers before a fresh `viewState` (and so a
  // fresh set of `addDisposer` registrations) is derived. Uses the same `runDisposers()` as a real
  // disconnect, but does not set `disposersRan`: this swap is not the element's terminal teardown,
  // so the next generation's disposers must still register normally instead of firing immediately.
  isolateTeardownStage(errors, () => el.runDisposers());
  // A commit still with the scheduler was handed to the old one, which the edit may have replaced
  // because it never ran it. The next generation schedules its own.
  el.commitScheduled = false;
  rethrowTeardownErrors(errors, 'hot-reload teardown');
}

/**
 * Dev-only. A hot swap refreshes only the instances connected when it ran, so an element detached
 * across one comes back holding the previous generation's state, controllers and disposers while
 * `activeOptions` already points at the new template. When the options this element's state was
 * derived from are no longer the active ones, run the live swap's steps here, before the render
 * effect is installed: snapshot the state, release the old generation, derive the active one, and
 * carry compatible values back. An element detached across several swaps derives once, under the
 * latest generation. A swap the compatibility gate rejected never repoints `activeOptions`, so such
 * an element reconnects exactly as a live one stayed: untouched.
 *
 * The record moves only when a derive succeeds, so an element whose swap or re-derive threw (the
 * apply seam recovers the former to a full reload) is still stale on its next connect and retries
 * `state()` there instead of rendering the new template over the old state.
 */
function refreshStaleGeneration(el: HotElement, def: HotDefinition): void {
  if (hotReloadHook === null) return;
  const derivedFrom = stateGeneration.get(el);
  if (derivedFrom === undefined || derivedFrom === def.activeOptions) return;
  const carried = snapshotStateSignals(el.viewState);
  teardownGeneration(el);
  el.viewState = el.deriveState();
  restoreStateSignals(el.viewState, carried);
}

/** Register this live instance's HMR controls. A no-op until the HMR hook is installed, and for the
 * connect that ends a hot swap, whose instance is registered. `connect` is the element's connect step. */
function registerHotControls(el: HotElement, def: HotDefinition, connect: () => void): void {
  if (hotReloadHook === null || hotControlsByInstance.has(el)) return;
  const controls: HotReloadInstanceControls = {
    snapshotState: () => snapshotStateSignals(el.viewState),
    stateKeys: () => stateSignalKeys(el.viewState),
    restoreState: (values) => restoreStateSignals(el.viewState, values),
    teardown: () => teardownGeneration(el),
    rederive: () => {
      // Re-run the swapped-in state factory (attaches the new generation's self-attached
      // controllers after the surviving external ones, with `connected === false`, so they get their
      // acquire edge from `rebuild`'s fan with the externals, not here).
      el.viewState = el.deriveState();
    },
    // Nothing when the new `state()` removed the element, or moved it, which connected it again.
    rebuild: () => untrack(connect),
  };
  hotControlsByInstance.set(el, controls);
  hotInstancesOf(def).add(controls);
}

/** Stop tracking a disconnected instance: it has no DOM for a hot swap to refresh. A no-op until
 * the HMR hook is installed. */
function deregisterHotControls(el: object, def: HotDefinition): void {
  if (hotReloadHook === null) return;
  const controls = hotControlsByInstance.get(el);
  if (controls === undefined) return;
  hotInstancesByDefinition.get(def)?.delete(controls);
  hotControlsByInstance.delete(el);
}

/** Record which generation a successful `state()` derived from, and the controllers it attached
 * (those added since `attachedBefore`); see `stateGeneration` and `stateControllers`. A no-op until
 * the HMR hook is installed. */
function recordStateGeneration(
  el: ViewInstance,
  def: HotDefinition,
  attachedBefore: readonly ReactiveController[]
): void {
  if (hotReloadHook === null) return;
  stateGeneration.set(el, def.activeOptions);
  stateControllers.set(el, el.controllers.addedSince(attachedBefore));
}

/** `def`'s live-instance set, created on first use. */
function hotInstancesOf(def: object): Set<HotReloadInstanceControls> {
  let instances = hotInstancesByDefinition.get(def);
  if (instances === undefined) {
    instances = new Set();
    hotInstancesByDefinition.set(def, instances);
  }
  return instances;
}

/**
 * `defineView`'s step before it registers a tagged definition. With the HMR hook installed, a
 * re-definition of an already-registered tag is a hot update and never a registration collision: the
 * hook swaps the live implementation behind the stable class (which the platform forbids
 * re-registering), and this returns that stable class for `defineView` to return instead. Returns
 * `undefined`, so `defineView` registers `stableClass` as usual, when the hook is not installed or
 * the tag is seen for the first time.
 */
function registerHotDefinition<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(
  tag: string,
  def: ViewDefinition<S, P, R, E, C>,
  stableClass: DefinedViewConstructor<P, R, E>
): DefinedViewConstructor<P, R, E> | undefined {
  if (hotReloadHook === null) return undefined;
  const decision = hotReloadHook(
    {
      tag,
      propKeys: def.propEntries.map(([key]) => key),
      propertyKeys: def.propertyEntries.map(([key]) => key),
      // The declared events/cssStates maps, so the gate can compare them the same way it compares
      // propKeys/propertyKeys. Built from the entries arrays rather than read off the options: both
      // are already validated (empty-name / CSS-<custom-ident> checks in `resolveViewDefinition`),
      // and reusing the entries keeps one source of truth with `eventDeclarationOf`/the
      // constructor's cssStates loop.
      events: Object.fromEntries(def.eventEntries),
      cssStates: Object.fromEntries(def.cssStateEntries),
      stableClass,
      // Validated dev-only boundary: HMR feeds a structurally-compatible options object for the
      // same tag; the compatibility gate in define-view-hmr.ts rejects declared-input and declared-
      // events/cssStates changes before this ever repoints a live definition.
      applyOptions: (next) => {
        const { activeOptions, propertyEntries, redactSet, schedule } = resolveViewDefinition(
          next as unknown as DefineViewOptions<S, P, R, E, C>
        );
        Object.assign(def, { activeOptions, propertyEntries, redactSet, schedule });
      },
      instances: hotInstancesOf(def),
    },
    // The options this `defineView` call was given: nothing has repointed a definition built a
    // moment ago.
    def.activeOptions as unknown as DefineViewOptions<
      unknown,
      ViewProps,
      ViewProperties,
      ViewEvents,
      ViewCssStates
    >
  );
  // `swapped`: the stable class of this tag, whose declared inputs/events the compatibility gate
  // has just confirmed unchanged. `reload`: the page is about to reload, discarding this module.
  // `register`: the first definition of this tag, which `defineView` registers.
  if (decision.kind === 'register') return undefined;
  return decision.stableClass as DefinedViewConstructor<P, R, E>;
}

/** The HMR steps `defineView` and the lifecycle functions take, each a no-op until the HMR hook is
 * installed. */
interface ViewHotReload {
  /** `defineView`, before registering a tagged definition: {@link registerHotDefinition}. */
  readonly define: typeof registerHotDefinition;
  /** `disconnectView`: {@link deregisterHotControls}. */
  readonly deregister: typeof deregisterHotControls;
  /** `deriveViewState`, once `state()` has returned: {@link recordStateGeneration}. */
  readonly recordDerivation: typeof recordStateGeneration;
  /** `connectView`, on a reconnect, before the render effect: {@link refreshStaleGeneration}. */
  readonly refresh: typeof refreshStaleGeneration;
  /** `connectView`, last: {@link registerHotControls}. */
  readonly register: typeof registerHotControls;
}

const HOT_RELOAD_STEPS: ViewHotReload = {
  define: registerHotDefinition,
  deregister: deregisterHotControls,
  recordDerivation: recordStateGeneration,
  refresh: refreshStaleGeneration,
  register: registerHotControls,
};

/**
 * Dev-only: the HMR steps, `undefined` in a production build. `defineView` and the lifecycle
 * functions reach every HMR step through this binding and nothing else, so it decides whether the
 * HMR machinery is in a bundle.
 *
 * The branch below is a bare `process.env.NODE_ENV` read inside a `try`, the gate this package's
 * other dev-only code uses (see `signals.ts`'s), so the one define that removes the rest of it
 * removes this too. A production bundle folds the branch away, which leaves an empty `try` that the
 * bundler drops with its `catch`; then nothing references `HOT_RELOAD_STEPS`, and the steps, the
 * per-instance and per-definition records only they touch, the `activeOptions` writer and the
 * hook slot they read (`define-view-hooks.ts`) are all dropped.
 * `define-view-hmr.prod-bundle.node.test.ts` shows this for esbuild and Vite.
 *
 * The `catch` is reached only where `process` itself is missing: an unbundled consumer (a no-build
 * import map), whose modules are never tree-shaken. Unlike the diagnostics, HMR stays available
 * there: with no production signal, this takes the development posture `isProductionEnvironment()`
 * takes (`environment.ts`). The steps still do nothing until the HMR hook is installed.
 */
export let viewHotReload: ViewHotReload | undefined;
try {
  if (process.env.NODE_ENV !== 'production') {
    viewHotReload = HOT_RELOAD_STEPS;
  }
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  viewHotReload = HOT_RELOAD_STEPS;
}
