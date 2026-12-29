// The element class every `defineView` call generates.
//
// `createDefinedViewClass` declares the class inside the call on purpose: its `extends HTMLElement`
// resolves the global at `defineView` time (tests swap the global to reproduce the platform's
// upgrade-reuse shape), and every definition gets its own constructor, because the platform forbids
// binding one constructor to two tags. The class itself is only fields and one-line methods; each
// lifecycle step is a module-level function below that receives the element and the shared {@link
// ViewDefinition}.
//
// The method and field names are part of behavior: the reserved-input guard rejects a
// `props`/`properties` name that matches any of them (see `reservedViewInputNames`), so a rename here
// changes which input names a definition accepts.
import { AriaDefaults } from './aria-defaults.js';
import { ControllerRegistry } from './controller-registry.js';
import { CustomStates } from './custom-states.js';
import {
  resolveViewDefinition,
  type ViewDefinition,
  type ViewInputDefinition,
} from './define-view-definition.js';
import { UNDECLARED_EVENT } from './diagnostic-registry.js';
import { DefineViewFlushLoopError } from './define-view-errors.js';
import { emitDiagnostic } from './diagnostics.js';
import { nothing } from 'lit-html';
import { hotReloadHook, instrumentationHook } from './define-view-hooks.js';
import { applyAttributeChange, installInputAccessors } from './define-view-inputs.js';
import {
  createInstrumentationTarget,
  restoreStateSignals,
  snapshotStateSignals,
  stateSignalKeys,
} from './define-view-inspection.js';
import type {
  DefinedViewConstructor,
  DefineViewHost,
  DefineViewOptions,
  HotReloadInstanceControls,
  InputAccessors,
  Renderable,
  ViewCssStates,
  ViewCssStateWriter,
  ViewEventDetailArgs,
  ViewEvents,
  ViewProperties,
  ViewProps,
} from './define-view-types.js';
import { isProductionEnvironment } from './environment.js';
import { flushTracer } from './flush-trace.js';
import { noteViewRender } from './frame-commit-check.js';
import type { RunCommit } from './flush-trace-types.js';
import { cancelParserWait, isBeingParsed, waitForParser } from './parser-wait.js';
import type { ReactiveController } from './reactive-controller.js';
// The package's own batching wrapper around `render()`, not lit-html's raw export, so this
// element's own render effect gets the same auto-batched `@event=` handlers every consumer does.
import { render } from './render.js';
import { reportRenderError } from './render-errors.js';
import { openStrictReadWindow } from './strict-read-check.js';
import {
  effect,
  signal,
  unowned,
  untrack,
  type Dispose,
  type RenderEffectOptions,
  type Signal,
} from './signals.js';

/** Caps the pathological re-entrant render drain: a controller whose `hostUpdate`/
 * `hostUpdated` unconditionally calls `requestUpdate()`, so every drained render immediately dirties
 * the next one and the loop never settles. Same value as `MountHost`'s `MAX_FLUSH_ITERATIONS`, but
 * a module-private constant of its own rather than a reach into that module's non-exported one: the
 * two hosts share only the `ReactiveControllerHost` contract and keep their loop-guard wiring
 * internal. */
const MAX_RENDER_FLUSH_ITERATIONS = 100;

/** `updateComplete` before any update is pending: one already-resolved promise shared by every
 * element (a settled promise is immutable), instead of one allocated per instance. */
const settledUpdate: Promise<boolean> = Promise.resolve(true);

// The private instance fields DefinedView initializes (before/inside its constructor). An input
// named identically collides with the pre-upgrade property capture (which would delete the real
// field and reroute internal writes through the consumer signal). These are instance fields, not
// prototype members, so they can't be discovered by walking the prototype chain; keep this list in
// sync with the `ViewElement` fields below.
const RESERVED_VIEW_FIELDS: ReadonlySet<string> = new Set([
  'propSignals',
  'inputAccessors',
  'viewState',
  'disposeEffect',
  'controllers',
  'renderTick',
  'connected',
  'updatePromise',
  'resolveUpdate',
  'latestTemplate',
  'hasLatestTemplate',
  'commitScheduled',
  'flushing',
  'pendingRerender',
  'disposers',
  'disposersRan',
  'capturedContent',
  'ariaDefaultsWriter',
  'cssStateWriter',
]);

/** Unions the internal instance fields above with every own property name on `ctor`'s prototype
 * chain down to (but excluding) `Object.prototype`, capturing the class's own members
 * (`updateComplete`, `connectedCallback`, `requestUpdate`, `addController`, …) and the
 * HTMLElement/Element/Node chain (`title`, `hidden`, `id`, `click`, `addEventListener`, …). Used to
 * reject a `props`/`properties` input name that would shadow a reserved element member. */
export function reservedViewInputNames(ctor: { readonly prototype: object }): Set<string> {
  const names = new Set<string>(RESERVED_VIEW_FIELDS);
  let proto: object | null = ctor.prototype;
  while (proto !== null && proto !== Object.prototype) {
    for (const n of Object.getOwnPropertyNames(proto)) names.add(n);
    proto = Object.getPrototypeOf(proto) as object | null;
  }
  return names;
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

/** The failure of a source reaches the template that reads it, which the element contains. */
const RENDER_EFFECT: RenderEffectOptions = { bodyGetsSourceErrors: true };

/** Elements whose `state()` has returned (whatever it returned, `undefined` included). Kept apart
 * from `viewState`'s value, and module-private rather than an instance field, so it adds no
 * reserved input name (`RESERVED_VIEW_FIELDS`). */
const stateDerived = new WeakSet<object>();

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

/** What an update threw, boxed so a thrown `undefined` still counts. */
interface RenderFailure {
  readonly error: unknown;
}

/**
 * Elements whose connect is running application code before there is anything to release: `state()` and
 * the first render. That code can remove or move the element, so meanwhile its connect and disconnect
 * callbacks do nothing. A move then keeps the one state and the one render effect, and `connectView`
 * disconnects an element that ended outside the document, which disposes what it made. Module-private
 * rather than an instance field, so it adds no reserved input name (`RESERVED_VIEW_FIELDS`).
 */
const connecting = new WeakSet<object>();

/** The descendant of each element that had the focus when the capture took it out of the document,
 * until the first commit has put it back (see `restoreFocus`) or the element disconnects.
 * Module-private for the same reason. */
const focusedContent = new WeakMap<object, HTMLElement>();

/** The disposer of the reaction tracking each element's last deferred commit (see
 * `trackDeferredCommit`). Module-private rather than an instance field, so it adds no reserved
 * input name (`RESERVED_VIEW_FIELDS`). */
const commitTrackers = new WeakMap<object, Dispose>();

/** The generated element's instance state and internal methods, as the lifecycle functions see it. */
interface ViewElement<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
> extends DefineViewHost<E, C> {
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
  deriveState(): S;
  /** The per-connection render effect's disposer (unlike `viewState`, which survives a reconnect). */
  disposeEffect: Dispose | undefined;
  /**
   * Component-owned lifecycle cleanup: everything `state()` registers via `host.addDisposer(...)`.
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
  /**
   * The read-only accessor object handed to `state()`/`template()`, backed by `propSignals`.
   * Created in the constructor so a property/attribute written before connect (the custom-element
   * upgrade case) already has a signal to land in, read on first render.
   */
  readonly inputAccessors: InputAccessors<P, R>;
  /** Returns whether the first run rendered; see `installRenderEffect`. */
  installRenderEffect(state: S): boolean;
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
  /**
   * Created lazily on first connect and kept across disconnect/reconnect so state survives a move in
   * the DOM tree; the render effect, by contrast, is per-connection. May legitimately be `undefined`
   * (`state()` returning nothing): whether it was derived is `stateDerived`'s answer.
   */
  viewState: S | undefined;
}

/**
 * Build the element class for one definition. It creates its state once on first connect, renders
 * the template into its own light DOM through an {@link effect} so signal writes re-render it (or into
 * the shadow root that `shadow.ts` gives the element), and
 * disposes that effect on disconnect so a post-removal write never touches detached DOM. It also
 * implements `ReactiveControllerHost`, so reactive controllers attach directly.
 */
export function createDefinedViewClass<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(def: ViewDefinition<S, P, R, E, C>): DefinedViewConstructor<P, R, E> {
  class DefinedView extends HTMLElement implements ViewElement<S, P, R, E, C> {
    // Attributes the platform notifies `attributeChangedCallback` for: the kebab-cased prop names.
    static get observedAttributes(): readonly string[] {
      return def.observedAttributes;
    }

    readonly propSignals = new Map<string, Signal<unknown>>();
    readonly inputAccessors: InputAccessors<P, R>;
    viewState: S | undefined = undefined;
    disposeEffect: Dispose | undefined = undefined;
    capturedContent: readonly Node[] | undefined = undefined;
    readonly controllers = new ControllerRegistry();
    readonly renderTick = signal(0);
    connected = false;
    updatePromise: Promise<boolean> = settledUpdate;
    resolveUpdate: ((value: boolean) => void) | undefined = undefined;
    latestTemplate: Renderable = undefined;
    hasLatestTemplate = false;
    commitScheduled = false;
    flushing = false;
    pendingRerender = false;
    readonly disposers: Dispose[] = [];
    disposersRan = false;
    ariaDefaultsWriter: AriaDefaults | undefined = undefined;
    cssStateWriter: CustomStates | undefined = undefined;

    constructor() {
      super();
      this.inputAccessors = installInputAccessors<P, R>(this, def);
      initializeViewElement(this, def);
    }

    connectedCallback(): void {
      // An element connected by a parent's render runs inside that parent's render effect; the
      // effects its connection creates (render, state()) live until it disconnects, not until that
      // parent re-renders. Untracked too: a connect is an imperative edge, so the child's
      // `state()` and controller hooks neither subscribe that parent nor trip its write-cycle guard.
      untrack(() => unowned(() => connectView(this, def)));
    }

    deriveState(): S {
      return deriveViewState(this, def);
    }

    installRenderEffect(state: S): boolean {
      return installRenderEffect(this, def, state);
    }

    disconnectedCallback(): void {
      untrack(() => disconnectView(this, def));
    }

    scheduleCommit(): void {
      scheduleCommit(this, def);
    }

    commitRender(runCommit?: RunCommit): void {
      commitRender(this, runCommit);
    }

    attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
      applyAttributeChange(this, def, name, value);
    }

    // --- ReactiveControllerHost -------------------------------------------------------------------

    addController(controller: ReactiveController): void {
      // A controller added after connect still gets its acquire edge, and the element has already
      // rendered, so its item/anchor accessors see real DOM.
      this.controllers.add(controller);
    }

    removeController(controller: ReactiveController): void {
      // Release now if connected, or a controller's listeners/subscriptions leak with nothing
      // tracking them for the rest of the element's lifetime.
      this.controllers.remove(controller);
    }

    requestUpdate(): void {
      requestViewUpdate(this);
    }

    get updateComplete(): Promise<boolean> {
      return this.updatePromise;
    }

    addDisposer(dispose: Dispose): void {
      addViewDisposer(this, dispose);
    }

    get ariaDefaults(): AriaDefaults {
      return viewAriaDefaults(this);
    }

    get cssStates(): ViewCssStateWriter<C> {
      return viewCssStates(this);
    }

    emit<K extends keyof E & string>(type: K, ...detail: ViewEventDetailArgs<E[K]>): boolean {
      // The rest tuple is exactly zero or one element (see `ViewEventDetailArgs`); erase it to read
      // that one value out, since the conditional type is not indexable in the body.
      const [value] = detail as readonly unknown[];
      return emitDeclaredEvent(this, def, type, value);
    }

    runDisposers(): void {
      runDisposers(this.disposers);
    }
  }
  // The declared inputs are installed as accessors at runtime (`define-view-inputs.ts`) and the
  // declared events dispatched by `emit`, so the class constructs exactly the element type its
  // definition declares; the class body itself cannot spell members named by the definition.
  return DefinedView as unknown as DefinedViewConstructor<P, R, E>;
}

/** The rest of the constructor, after the input accessors exist. */
function initializeViewElement<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, def: ViewDefinition<S, P, R, E, C>): void {
  // Apply the declared initial CSS states. Only the `true` ones are written: `set(n, false)` on a
  // never-written name is a no-op either way, so skipping it behaves the same and leaves
  // `attachInternals()` uncalled for the common all-absent declaration. Loops zero times (and
  // touches nothing) for a definition with no `cssStates`.
  for (const [name, present] of def.cssStateEntries) {
    // Widened to the erased writer: `cssStateEntries` is `[string, boolean][]` (the same erasure
    // `propEntries` goes through), while the public getter narrows to the declared key union.
    if (present) (el.cssStates as ViewCssStateWriter).set(name, true);
  }
  viewInstrumentation?.(el, def);
}

/** Dev-only: hand a newly constructed element's instrumentation target to the installed hook
 * (`installDefineViewProfiler`). Builds nothing while no hook is installed. */
function instrumentViewElement<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, def: ViewDefinition<S, P, R, E, C>): void {
  if (instrumentationHook !== null) {
    instrumentationHook(createInstrumentationTarget(el, def, () => commitTrackers.get(el)));
  }
}

/**
 * Dev-only: {@link instrumentViewElement}, `undefined` in a production build. The element reaches
 * the instrumentation seam only through this binding, assigned by the same bare
 * `process.env.NODE_ENV` gate as {@link viewHotReload}. A production bundle folds the branch, so
 * `instrumentViewElement`, `createInstrumentationTarget` and the inspection helpers
 * (`define-view-inspection.ts`) are dropped (`define-view-hmr.prod-bundle.node.test.ts`), and nothing
 * reads the hook slot: `installDefineViewProfiler` has no effect there. What remains per
 * constructed element is one `undefined` check. With no `process` at all (an unbundled import map)
 * the seam takes the development posture, as HMR does, so devtools can still instrument such a page.
 */
let viewInstrumentation: typeof instrumentViewElement | undefined;
try {
  if (process.env.NODE_ENV !== 'production') {
    viewInstrumentation = instrumentViewElement;
  }
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  viewInstrumentation = instrumentViewElement;
}

/**
 * This element's ARIA-default writer per {@link DefineViewHost.ariaDefaults}, and the owner of its
 * single `ElementInternals` handle. Built on first use, so an element that never touches it (or
 * `cssStates`) attaches nothing; that laziness keeps both channels additive, and the "declaring
 * neither channel is unchanged" suite asserts an attach count of zero across a full
 * mount/update/teardown.
 *
 * Same ownership shape as `CompoundHostElement`: one `AriaDefaults` per element, holding the one
 * handle, with `customStates`/`cssStates` reading `internals` off it rather than calling
 * `attachInternals()` themselves. Anything in the element that needs the handle must go through
 * here: a second `attachInternals()` call throws `NotSupportedError` in every environment that
 * implements the method, which is every real browser plus jsdom. (happy-dom 20 implements none, so
 * it cannot see that class of bug; `define-view-internals.test.ts` runs under jsdom for this
 * reason.)
 */
function viewAriaDefaults<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>): AriaDefaults {
  return (el.ariaDefaultsWriter ??= new AriaDefaults(el));
}

/**
 * The declared-CSS-state writer, built on first use.
 *
 * Shares `ariaDefaults`' single handle rather than attaching its own; see `viewAriaDefaults` and
 * `AriaDefaults.internals` for why that is required. Resolved through an accessor rather than
 * captured because the handle may not exist yet (and is `null` where the environment implements no
 * `attachInternals` at all); `CustomStates` keeps its `has()` answers truthful in all three
 * environments (see its module header).
 */
function viewCssStates<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>): ViewCssStateWriter<C> {
  if (el.cssStateWriter === undefined) {
    el.cssStateWriter = new CustomStates(() => el.ariaDefaults.internals);
  }
  return el.cssStateWriter;
}

/** `connectedCallback`'s body. */
function connectView<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, def: ViewDefinition<S, P, R, E, C>): void {
  // One render effect per connection. An element can be out of the document again by the time its
  // callback runs, and one that waited for the parser can have connected meanwhile, when a parent
  // that waited with it took it out and put it back.
  if (el.connected || !el.isConnected || connecting.has(el)) return;
  const captures = el.capturedContent === undefined;
  // The parser runs `connectedCallback` at the start tag when the definition already exists
  // (registered from a classic/async script in <head>, a cached bundle), before any child has been
  // parsed; capturing then would project nothing, and the parser would append the children after
  // the rendered template. Wait until parsing has passed the element, then connect.
  if (captures && isBeingParsed(el)) {
    waitForParser(el, () => connectView(el, def));
    return;
  }
  // Design decision: capture-and-relocate light-DOM content into `inputAccessors.content`, once, on
  // this element's first connect, with the same "set once" guard shape `viewState` uses just below
  // (a private field starting `undefined`, never re-armed). Must run before `deriveState()`/the
  // first render so `inputs.content` is populated by the time `state()`/`template()` first see it.
  // The capture moves nodes rather than cloning them, so the original nodes (their event listeners,
  // ARIA attributes, ids, and any already-upgraded custom-element instances) survive intact; that
  // is what makes interactive descendants and accessible names/focus work with no extra wiring.
  //
  // With the `shadow` option the children stay where they are: `shadow.ts` sets `capturedContent` in the
  // constructor, so neither the wait above nor the capture below happens.
  //
  // Dynamic child changes: this is a one-time snapshot, not a live binding. A mutation to the
  // element's own children after this point (`el.appendChild(...)`, `el.innerHTML = ...`) is not
  // observed, matching `state()`, which also runs exactly once, lazily, on first connect.
  //
  // Reconnect: because capture is one-time and the captured nodes, once placed by a template
  // render, are literal descendants of `this`, an ordinary reconnect (the whole element subtree,
  // captured content included, moving as one unit) needs no special handling and does not
  // re-capture; `captures` is false by then.
  //
  // Conditional rendering: `inputs.content` is the array of captured nodes, so a template that
  // drops `${content}` (a collapsed panel) and renders it again, or switches between two wrappers,
  // re-inserts the same nodes each time; nothing is consumed by the first commit.
  //
  // HMR: the captured nodes live on this per-instance field, set once, independent of
  // `activeOptions`/generation swaps. The HMR `rederive()` closure in `registerHotControls` reads
  // the same already-captured `inputAccessors.content` (it only re-runs `activeOptions.state(...)`,
  // never this capture block), so a hot-swapped generation renders the original projected content
  // rather than an empty recapture (by then the light DOM has been drained into the template's
  // rendered output, so recapturing would find nothing to move).
  let rendered = false;
  connecting.add(el);
  try {
    if (captures) {
      // The nodes themselves, not a one-shot `DocumentFragment`, which its first commit empties, so
      // every commit of `inputs.content` re-inserts them. They leave the element after `state()`: when
      // that throws and there is no `fallback`, they are still on the page, with the focus.
      el.capturedContent = [...el.childNodes];
      (el.inputAccessors as { content: Renderable }).content = el.capturedContent;
    }
    // Every connect opens a new ownership interval for `addDisposer` registrations. A terminal
    // teardown that ran while the element was detached ended the previous one; a disposer registered
    // from here on (by a controller's `hostConnected`, by the generation a hot swap derives) waits
    // for the next removal instead of running at registration.
    el.disposersRan = false;
    // `el` satisfies `ReactiveControllerHost & HTMLElement` structurally (the class both extends
    // HTMLElement and implements the host interface), and is passed as `host` so state() can
    // self-attach a controller. Any controller it constructs calls `host.addController(...)`
    // synchronously here, which only pushes to `el.controllers` (still `connected === false` at this
    // point); the acquire edge fires from the `controllers.connect()` call below, as for an
    // externally attached controller, so ordering is the same either way. Whether `state()` has
    // produced this element's state is tracked in `stateDerived`, not read off
    // `viewState === undefined`: `undefined` is a legal `state()` result (a view that only attaches
    // controllers), and using it as the sentinel would re-run `state()`, stacking controllers, on
    // every reconnect. A `state()` that threw never lands in the set, so the next connect retries it. In
    // development, a hot swap that happened while this element was detached is caught up first, so
    // the render below never pairs the new template with the previous generation's state.
    let failure: RenderFailure | undefined;
    try {
      if (!stateDerived.has(el)) el.viewState = el.deriveState();
      else viewHotReload?.refresh(el, def);
    } catch (error) {
      failure = { error };
    }
    if (failure !== undefined && captures && def.activeOptions.fallback === undefined) {
      // Nothing replaces the children, so they stay, and the next connect captures them again. The
      // development check of the children may have made `content` a getter, which that could not assign.
      el.capturedContent = undefined;
      delete (el.inputAccessors as { content?: Renderable }).content;
    } else if (captures) {
      detachContent(el, el.capturedContent!);
    }
    if (failure !== undefined) {
      containRenderError(el, def, failure.error, 'state()');
    } else if (el.isConnected) {
      // Unless its own `state()` removed it.
      el.connected = true;
      rendered = el.installRenderEffect(el.viewState as S);
    }
  } finally {
    connecting.delete(el);
    if (!el.isConnected) disconnectView(el, def);
  }
  if (el.connected) {
    // `disconnectView` left `updatePromise` settled `false`; this connect's render has committed, so
    // with no update open the element is up to date. A later `requestUpdate()` opens its own promise.
    if (el.resolveUpdate === undefined) el.updatePromise = settledUpdate;
    // Dev-only HMR: register a narrow controls handle so a compatible hot update can refresh this
    // live instance in place (preserving its state). `viewHotReload` is `undefined` in a production
    // build, which compiles this step out. Before the controllers, whose `hostConnected` can remove
    // the element: its disconnect then finds the handle to take back.
    viewHotReload?.register(el, def);
    // hostConnected fires after the first render: unlike a shadow-DOM Lit element, this element's
    // controllers manage its freshly rendered light-DOM children (RovingTabindex reads its items in
    // hostConnected), so the nodes must exist by then. Controllers attached later get their acquire
    // edge from `addController` directly.
    el.controllers.connect();
    // Last, because a focus listener can remove the element. A commit that `schedule` deferred, or the
    // first one that works after a failure, restores the focus itself.
    if (rendered && !el.commitScheduled) restoreFocus(el);
  } else if (el.isConnected) {
    // `state()` threw. An edit that corrects it reaches this element too, and so does a new input.
    viewHotReload?.register(el, def);
    retryOnInput(el, def);
  }
}

/** Connect `el`, whose `state()` threw, again when one of its inputs changes: `state()` may have failed on
 * what an input held. In the place of the render effect, so a disconnect ends it. */
function retryOnInput<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, def: ViewDefinition<S, P, R, E, C>): void {
  let watching = false;
  const stop = effect(() => {
    for (const input of el.propSignals.values()) input();
    if (!watching) {
      watching = true;
      return;
    }
    stop();
    el.disposeEffect = undefined;
    untrack(() => unowned(() => connectView(el, def)));
  });
  el.disposeEffect = stop;
}

/**
 * The element's own answer to a throwing update (ADR-0045 §6): render the `fallback` of the definition, or
 * nothing, and report `error`. Never throws, so the write that caused the update returns and the other effects
 * of that write run. The render effect stays subscribed to what the update read before it threw, so the next
 * change of that tries again.
 *
 * The fallback is committed now, also under an injected scheduler: a commit that is still with the
 * scheduler must not put the failed update on the page (`hasLatestTemplate`).
 */
function containRenderError<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(
  el: ViewElement<S, P, R, E, C>,
  def: ViewDefinition<S, P, R, E, C>,
  error: unknown,
  failed: string
): void {
  el.hasLatestTemplate = false;
  const { fallback } = def.activeOptions;
  // not-ui-text: a diagnostic
  let shown = fallback === undefined ? 'nothing' : 'its fallback';
  let fallbackFailure: RenderFailure | undefined;
  if (fallback !== undefined) {
    try {
      commitTemplate(el, fallback(error, el.inputAccessors), undefined);
    } catch (fallbackError) {
      fallbackFailure = { error: fallbackError };
      shown = 'nothing';
    }
  }
  // Children that were never taken out stay: `state()` threw and nothing replaces them.
  if (shown === 'nothing' && el.capturedContent !== undefined) {
    try {
      commitTemplate(el, nothing, undefined);
    } catch (clearError) {
      // A directive or an effect of the old template that threw while it was taken off the page.
      fallbackFailure ??= { error: clearError };
    }
  } else if (shown === 'nothing') {
    shown = 'what is between its tags'; // not-ui-text: a diagnostic
  }
  reportRenderError(error, el, failed, shown);
  if (fallbackFailure !== undefined) {
    reportRenderError(fallbackFailure.error, el, 'its fallback', shown);
  }
}

/**
 * Take the captured children out of the element, for the template to put back, and remember the one that
 * held document focus, if any. A child that `state()` has put somewhere else stays there.
 *
 * A child that held the focus at this moment (the pre-upgrade case: a user or assistive technology
 * focused it before the defining module loaded) is blurred: it leaves the document until the first
 * commit re-inserts it, and the DOM spec blurs a focused element as soon as it is disconnected. Leaving
 * the focus wherever the browser puts it (`document.body`) would be a real regression, so
 * {@link restoreFocus} gives it back once that commit has placed this same node. The node is never
 * cloned, so focus returns to the element the user or assistive technology had focused.
 */
function detachContent(el: HTMLElement, nodes: readonly Node[]): void {
  const activeElement = document.activeElement as HTMLElement;
  // Duck-typed rather than `instanceof HTMLElement` (the repo's `@nkzw/no-instanceof` rule, same
  // rationale as `define-unregistered-element-check.ts`'s `asElementNode`): a plain `Element` has
  // no `.focus()`, so checking for the method narrows exactly as far as this code needs without an
  // `instanceof` check that also breaks across realms/iframes. `contains(null)` is false.
  if (el.contains(activeElement) && typeof activeElement.focus === 'function') {
    focusedContent.set(el, activeElement);
  }
  for (const node of nodes) if (node.parentNode === el) el.removeChild(node);
}

/** Focus the captured child that lost the focus to the capture, now that a commit has put it back. Only
 * if nothing else took the focus since, and never for a template that leaves the child out. */
function restoreFocus(el: HTMLElement): void {
  const child = focusedContent.get(el);
  if (child === undefined) return;
  focusedContent.delete(el);
  const { activeElement, body } = document;
  if (el.contains(child) && (activeElement ?? body) === body) child.focus();
}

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
function teardownGeneration<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>): void {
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
function refreshStaleGeneration<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, def: ViewDefinition<S, P, R, E, C>): void {
  if (hotReloadHook === null) return;
  const derivedFrom = stateGeneration.get(el);
  if (derivedFrom === undefined || derivedFrom === def.activeOptions) return;
  const carried = snapshotStateSignals(el.viewState);
  teardownGeneration(el);
  el.viewState = el.deriveState();
  restoreStateSignals(el.viewState, carried);
}

/** Register this live instance's HMR controls. A no-op until the HMR hook is installed, and for the
 * connect that ends a hot swap, whose instance is registered. */
function registerHotControls<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, def: ViewDefinition<S, P, R, E, C>): void {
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
    rebuild: () => untrack(() => connectView(el, def)),
  };
  hotControlsByInstance.set(el, controls);
  hotInstancesOf(def).add(controls);
}

/** Stop tracking a disconnected instance: it has no DOM for a hot swap to refresh. A no-op until
 * the HMR hook is installed. */
function deregisterHotControls<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, def: ViewDefinition<S, P, R, E, C>): void {
  if (hotReloadHook === null) return;
  const controls = hotControlsByInstance.get(el);
  if (controls === undefined) return;
  hotInstancesByDefinition.get(def)?.delete(controls);
  hotControlsByInstance.delete(el);
}

/** Record which generation a successful `state()` derived from, and the controllers it attached
 * (those added since `attachedBefore`); see `stateGeneration` and `stateControllers`. A no-op until
 * the HMR hook is installed. */
function recordStateGeneration<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(
  el: ViewElement<S, P, R, E, C>,
  def: ViewDefinition<S, P, R, E, C>,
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

// Dev-only: run `state()` inside a strict-read window (`strict-read-check.ts`). The branch is a
// bare `process.env.NODE_ENV` read inside a `try`, for the reasons given at `signals.ts`'s
// production gate: only the bare expression folds in a production bundle, which then drops the
// module.
let strictReadWindow: typeof openStrictReadWindow | undefined;
try {
  if (process.env.NODE_ENV !== 'production') {
    strictReadWindow = openStrictReadWindow;
  }
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
}

// Dev-only: count renders between two frames (`frame-commit-check.ts`). The same gate as above.
let viewRenderCheck: typeof noteViewRender | undefined;
try {
  if (process.env.NODE_ENV !== 'production') {
    viewRenderCheck = noteViewRender;
  }
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
}

/**
 * Runs `activeOptions.state(...)`, tearing down (via `runDisposers`) any disposer it registered
 * before throwing, then re-throwing. This matches `effect()`'s own first-run-throws teardown in
 * signals.ts (a reaction that throws on its first run is fully disposed before the throw reaches
 * the caller), for the same reason: a failed setup must not leak. The element stays out of
 * `stateDerived` on a throw here, so a later reconnect retries `state()` from scratch, registering
 * a fresh generation of disposers into the (now empty, via `runDisposers`) collection.
 */
function deriveViewState<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, def: ViewDefinition<S, P, R, E, C>): S {
  const attachedBefore = el.controllers.snapshot();
  try {
    const runState = (): S => def.activeOptions.state(el.inputAccessors, el);
    const state =
      strictReadWindow === undefined ? runState() : strictReadWindow(el.localName, runState);
    stateDerived.add(el);
    viewHotReload?.recordDerivation(el, def, attachedBefore);
    return state;
  } catch (err) {
    el.runDisposers();
    // Controllers `state()` attached were never acquired (the element is not connected here);
    // drop them so the retry's `state()` does not stack a second copy.
    el.controllers.removeAddedSince(attachedBefore);
    throw err;
  }
}

/**
 * The single render engine, separate so a hot update can rebuild it against a swapped-in `template`
 * + freshly derived `state`. `renderTick()` is read unconditionally so `requestUpdate()` can force
 * a re-render off state the template does not itself read; a state/prop signal read inside the
 * template subscribes the effect the ordinary way. `template()` evaluates here, synchronously, on
 * every triggering write: that read is what keeps the effect subscribed to whatever signals the
 * template touches, so it cannot be deferred (see `define-view.ts`'s header, point 3). Only the DOM
 * commit (+ `hostUpdated`) goes through `scheduleCommit`, which is the same synchronous call when
 * no `schedule` option was given.
 *
 * The body is a bounded drain loop like `MountHost.flush()`'s
 * `do/while (pendingFlush)`, so it can take several passes. A controller may legitimately
 * `requestUpdate()` from `hostUpdate` or
 * (under the synchronous scheduler, where `scheduleCommit` nests `commitRender` right here)
 * `hostUpdated`, off state it just derived. Both hooks therefore run inside this effect run under
 * sync, so their `requestUpdate()` cannot write `renderTick` (that would be the effect writing a
 * signal it reads, a `ReactiveCycleError`); `requestUpdate` sets `pendingRerender` instead while
 * `flushing` is true, and this loop re-drains it in place, as `MountHost` does. `flushing` is owned
 * by this loop for its whole duration (never toggled inside `commitRender`, which under sync runs
 * mid-loop and would otherwise clear it early). Reads `activeOptions.template` so a hot-swapped
 * template renders on the next run; in production `activeOptions === options` always.
 *
 * A throw is contained here (`containRenderError`) and never leaves the effect, so the effect stays
 * subscribed to what it read before the throw (the input the template choked on), and the next write of
 * that re-renders. Returns whether the first run rendered.
 */
function installRenderEffect<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, def: ViewDefinition<S, P, R, E, C>, state: S): boolean {
  let rendered = true;
  el.disposeEffect = effect(() => {
    // The last deferred commit's reads were tracked for this run; the commit this run schedules
    // tracks its own.
    releaseCommitTracking(el);
    el.renderTick();
    el.flushing = true;
    try {
      let iterations = 0;
      do {
        if (++iterations > MAX_RENDER_FLUSH_ITERATIONS) {
          el.pendingRerender = false;
          const names = el.controllers.names();
          throw new DefineViewFlushLoopError(
            `defineView render flush did not settle after ${MAX_RENDER_FLUSH_ITERATIONS} ` +
              `re-entrant iterations (controllers: ${names}). A controller's ` +
              `hostUpdate/hostUpdated is likely calling requestUpdate() unconditionally instead ` +
              `of in response to an actual state change.`
          );
        }
        el.pendingRerender = false;
        el.controllers.run('hostUpdate');
        el.latestTemplate = def.activeOptions.template(state, el.inputAccessors);
        // Set alongside `latestTemplate` on every evaluation (including one that computes to
        // `undefined`): this is what lets `commitRender` below tell "a template was computed to
        // undefined" apart from "no template computed yet".
        el.hasLatestTemplate = true;
        el.scheduleCommit();
      } while (el.pendingRerender);
    } catch (error) {
      // An `updateComplete` opened during this run did not complete cleanly, so it settles `false`,
      // on a re-render as well as the first run.
      const resolve = el.resolveUpdate;
      el.resolveUpdate = undefined;
      resolve?.(false);
      rendered = false;
      containRenderError(el, def, error, 'its render');
    } finally {
      el.flushing = false;
    }
  }, RENDER_EFFECT);
  return rendered;
}

/** `disconnectedCallback`'s body. */
function disconnectView<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, def: ViewDefinition<S, P, R, E, C>): void {
  // Removed by its own connect, which looks at the outcome when it ends (see `connecting`), or
  // while still waiting for the parser: nothing was set up, so nothing to undo.
  if (connecting.has(el) || cancelParserWait(el)) return;
  el.connected = false;
  focusedContent.delete(el);
  // Each teardown stage below can throw (a render effect's cleanup, a controller's
  // `hostDisconnected`). One throwing stage must not skip the later ones, above all the terminal
  // teardown scheduling and the HMR instance cleanup, so every stage is isolated, and the collected
  // error(s) are rethrown once, after all of them have run.
  const errors: unknown[] = [];
  const disposeEffect = el.disposeEffect;
  el.disposeEffect = undefined;
  isolateTeardownStage(errors, () => disposeEffect?.());
  isolateTeardownStage(errors, () => releaseCommitTracking(el));
  // Any awaited `updateComplete` from before teardown settles `false` (Lit's convention: the update
  // did not complete cleanly), including one opened by `requestUpdate()` whose scheduled commit has
  // not fired yet (with an async scheduler that commit can still be outstanding at this point).
  const resolve = el.resolveUpdate;
  el.resolveUpdate = undefined;
  resolve?.(false);
  el.updatePromise = Promise.resolve(false);
  isolateTeardownStage(errors, () => el.controllers.disconnect());
  // The element's real disconnect (as opposed to the dev-only HMR `teardown` closure in
  // `registerHotControls`, which reuses `runDisposers()` without the terminal flag) ends the
  // ownership interval of the `addDisposer` registrations, unless it is half of a DOM move, which
  // the
  // platform reports as a synchronous disconnect + reconnect. See `scheduleTerminalTeardown`.
  scheduleTerminalTeardown(el);
  // Dev-only HMR: stop tracking this instance. Compiled out of a production build with the
  // connect-side registration.
  viewHotReload?.deregister(el, def);
  rethrowTeardownErrors(errors, 'disconnect');
}

/**
 * Run one teardown stage, recording (instead of propagating) its throw so the stages after it still
 * run. Paired with {@link rethrowTeardownErrors}, called once every stage has had its turn. Shared
 * by the real disconnect and the HMR `teardown` so both follow the same all-stages-run rule.
 */
function isolateTeardownStage(errors: unknown[], stage: () => void): void {
  try {
    stage();
  } catch (err) {
    errors.push(err);
  }
}

/** Rethrow what {@link isolateTeardownStage} collected: the lone error as-is, several aggregated.
 * */
function rethrowTeardownErrors(errors: readonly unknown[], phase: string): void {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, `${errors.length} teardown stage(s) threw during ${phase}`);
  }
}

/**
 * Hand the latest computed template to `schedule` for a coalesced commit. Re-entrant calls while a
 * commit is already outstanding are no-ops: `commitRender` reads `latestTemplate` fresh when it
 * runs, so one outstanding callback picks up every write that landed since it was scheduled,
 * however many `scheduleCommit` calls that produced.
 */
function scheduleCommit<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, def: ViewDefinition<S, P, R, E, C>): void {
  if (el.commitScheduled) return;
  el.commitScheduled = true;
  // Dev only (`flushTracer` is `undefined` in production): a commit scheduled from inside a traced
  // op joins that op's trace when it runs.
  const tracer = flushTracer;
  const trace = tracer?.capture();
  const commit =
    tracer === undefined || trace === undefined
      ? () => el.commitRender()
      : () => tracer.run(trace, {}, (runCommit) => el.commitRender(runCommit));
  def.schedule(() => {
    try {
      commit();
    } catch (error) {
      // The render effect contains what a commit inside its own run threw.
      if (el.flushing) throw error;
      untrack(() => containRenderError(el, def, error, 'its render'));
    }
  });
}

/** Patch the DOM with `latestTemplate` and fan `hostUpdated`: the deferred half of a render. Runs
 * synchronously (in the same call stack as the triggering write) under the default scheduler; runs
 * later, once, under an injected coalescing one. */
function commitRender<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, runCommit?: RunCommit): void {
  el.commitScheduled = false;
  if (!el.connected) {
    // Disconnected between scheduling and the scheduler firing (e.g. a pending rAF): no DOM to
    // render into. Settle the same way `requestUpdate()`'s own post-disconnect guard does.
    const resolve = el.resolveUpdate;
    el.resolveUpdate = undefined;
    resolve?.(false);
    return;
  }
  // Guard on `hasLatestTemplate`, not `template === undefined`. `Renderable` (the `template()`
  // return type) includes `undefined` as a real, author-returned payload ("render nothing", e.g. a
  // conditional empty root), so the value alone cannot distinguish "nothing computed yet"
  // (defensive: `installRenderEffect` always sets `hasLatestTemplate` before `scheduleCommit` runs,
  // so this branch is unreachable in practice) from "a template computed to undefined", which must
  // still commit (clearing whatever was previously rendered) rather than be skipped.
  if (!el.hasLatestTemplate) return;
  const template = el.latestTemplate;
  // `render(...)` (a template that throws while building/patching DOM) or a controller's
  // `hostUpdated` hook can throw. Without this try/finally, a throw would skip settling:
  // `resolveUpdate` would never be cleared, so `updateComplete` would never settle, and every later
  // `requestUpdate()` (guarded by `el.resolveUpdate === undefined`) would reuse that same promise
  // instead of opening a fresh one, leaving `updateComplete` stuck after one failed commit.
  // `committed` starts `false` and flips `true` only once both calls below have returned without
  // throwing, so the `finally` settles `true` on success and `false` on either throw,
  // `defineView`'s "did not complete cleanly" convention, also used by the disconnect branch above.
  // The `finally` does not catch: the error goes on to the render effect, or to the callback the
  // scheduler ran, which contain it.
  let committed = false;
  try {
    // Inside the render effect's run (the synchronous scheduler), the effect tracks what lit-html
    // reads while committing; a commit the scheduler deferred tracks it in a reaction of its own.
    if (!el.flushing) {
      trackDeferredCommit(el, template, runCommit);
      // The scheduler can fire inside another reaction, which a focus listener must not subscribe.
      untrack(() => restoreFocus(el));
    } else {
      commitTemplate(el, template, runCommit);
      // Not here: a focus listener may write what the template reads. The connect restores the focus
      // when it is done, unless this is the first commit that works after a render that threw.
      if (focusedContent.has(el)) queueMicrotask(() => restoreFocus(el));
    }
    el.controllers.run('hostUpdated');
    committed = true;
    viewRenderCheck?.(el);
  } finally {
    const resolve = el.resolveUpdate;
    el.resolveUpdate = undefined;
    resolve?.(committed);
  }
}

/** Render `template` into the element, or into its shadow root (`shadow.ts`). */
function commitTemplate(
  el: HTMLElement,
  template: Renderable,
  runCommit: RunCommit | undefined
): void {
  const root = el.shadowRoot ?? el;
  if (runCommit === undefined) render(template, root);
  else runCommit(() => render(template, root));
}

/**
 * Commit `template` inside a reaction of its own, so a signal lit-html reads while committing (a
 * `guard` or `repeat` callback, a `map` generator, a custom directive's `render`, a `ref` callback)
 * is a dependency of the view, as it is when the render effect runs the commit itself. A change to
 * one re-runs the render effect, which releases this reaction; the reaction renders nothing again.
 * It is also released on disconnect, and replaced by the element's next deferred commit.
 *
 * `hostUpdated` stays outside it, as a deferred commit's post-commit hook: a controller there may
 * read a signal and write it (a measurement), which a tracking reaction would refuse as a cycle.
 *
 * A commit that throws keeps what it read before the throw tracked, as the render effect does for
 * a throwing render, so a change of that tries again.
 */
function trackDeferredCommit<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, template: Renderable, runCommit: RunCommit | undefined): void {
  releaseCommitTracking(el);
  const { disposeEffect } = el;
  let committed = false;
  let failure: RenderFailure | undefined;
  // Unowned: the scheduler may fire inside another reaction's run, which must not adopt it.
  const dispose = unowned(() =>
    effect(() => {
      if (committed) {
        el.renderTick.set(el.renderTick.peek() + 1);
        return;
      }
      committed = true;
      try {
        commitTemplate(el, template, runCommit);
      } catch (error) {
        failure = { error };
      }
    })
  );
  // The commit removed the element, or moved it, which installed another render effect: the release
  // that belongs to this reaction has been and gone.
  if (el.disposeEffect === disposeEffect) commitTrackers.set(el, dispose);
  else dispose();
  if (failure !== undefined) throw failure.error;
}

/** Dispose the reaction tracking `el`'s last deferred commit, if one is live. */
function releaseCommitTracking(el: object): void {
  const dispose = commitTrackers.get(el);
  if (dispose === undefined) return;
  commitTrackers.delete(el);
  dispose();
}

/** `requestUpdate()`'s body. */
function requestViewUpdate<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>): void {
  // A straggler (in-flight reader emission, queued microtask) can call this after disconnect, and
  // rendering would touch detached DOM. No-op and settle `updateComplete` false, as disconnect
  // does.
  if (!el.connected) {
    el.updatePromise = Promise.resolve(false);
    return;
  }
  // Open a pending `updateComplete`, like `MountHost.requestUpdate()`'s own `resolveUpdate`
  // pattern: the commit this triggers may be deferred by an injected scheduler, so `updateComplete`
  // cannot assume it is already resolved by the time this method returns.
  if (el.resolveUpdate === undefined) {
    el.updatePromise = new Promise<boolean>((resolve) => {
      el.resolveUpdate = resolve;
    });
  }
  // A controller calling this from `hostUpdate`/`hostUpdated` while the render drain is running
  // must not write `renderTick`: under the synchronous scheduler both hooks execute inside the
  // render effect's own run (`scheduleCommit` nests `commitRender` there), so a `renderTick.set`
  // would be the effect writing a signal it reads, and the signals re-entrancy guard would throw
  // (`ReactiveCycleError`). Record the request instead and let the effect's drain loop re-render in
  // place, the same `pendingFlush` mechanism `MountHost.requestUpdate()` uses mid-`flush`. This
  // sits after the post-disconnect guard and after opening `updateComplete` (as MountHost opens
  // `resolveUpdate` before its own `flushing` check), so a mid-flush request still surfaces on
  // `updateComplete`. Under an async scheduler `hostUpdated` runs later with `flushing === false`,
  // so it skips this branch and falls through to the ordinary `renderTick.set` follow-up below.
  if (el.flushing) {
    el.pendingRerender = true;
    return;
  }
  // Bump the tick the render effect reads: under the default synchronous scheduler this flushes all
  // the way through `commitRender` (and resolves the promise above) before this method returns; an
  // injected scheduler defers that resolution instead.
  el.renderTick.set(el.renderTick.peek() + 1);
}

// --- Component-owned lifecycle cleanup
// ------------------------------------------------------------
//
// Design decision: ownership interval. `state()` runs exactly once per element, lazily on first
// connect (`viewState` then survives disconnect/reconnect; only HMR replaces it, `rederive()` for a
// live instance and `refreshStaleGeneration` for one a swap skipped while detached). A
// disposable registered inside `state()` therefore has no "reacquire on reconnect" mechanism to
// hook into: nothing re-runs `state()` on an ordinary reconnect, so nothing could re-register it.
// `addDisposer`-registered work is accordingly scoped to the element's overall lifetime, not to
// each connect/disconnect cycle. It runs once the element has been disconnected and is still
// disconnected at the end of that microtask, and that is terminal: a later reconnect does not get
// those resources back. The reconnect does open a new interval for what is registered from then on
// (by a controller's `hostConnected`, by a hot swap's new generation), which runs at the next
// removal, not at registration. This limitation is intentional; an author who needs symmetric
// reacquire-on-reconnect semantics should use a `ReactiveController`, whose
// `hostConnected`/`hostDisconnected` fire every cycle. "Still disconnected at the end of the
// microtask" is what tells a removal from a move: a re-parent or a keyed reorder (`insertBefore`)
// is reported as a synchronous disconnect + reconnect (the same reading `context.ts` takes), and
// the element lives on with the same `viewState`, so tearing its registrations down there would
// leave a live element with dead effects/computeds.
// "Exactly once" (never "once per cycle") is enforced by `runDisposers` clearing the collection
// after it runs, so a second disconnect, however it might arise, is a safe no-op instead of a
// double-dispose.

/** Elements whose terminal teardown is already queued, so repeated disconnects within one microtask
 * queue it once. Module-private rather than an instance field, so it adds no reserved input name
 * (`RESERVED_VIEW_FIELDS`). */
const terminalTeardownQueued = new WeakSet<object>();

/**
 * Queue the terminal `addDisposer` teardown for the end of the current microtask, and skip
 * it if the element is connected again by then (a DOM move). Only an element whose `state()` has
 * produced its state owns registrations to end: a disconnect after a `state()` that threw (its
 * disposers already ran in `deriveViewState`) must not make the retry's registrations run at
 * registration time. A disposer that throws here throws from the microtask, i.e. to the global
 * error handler, since no caller is on the stack any more.
 */
function scheduleTerminalTeardown<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>): void {
  if (el.disposersRan || !stateDerived.has(el) || terminalTeardownQueued.has(el)) return;
  terminalTeardownQueued.add(el);
  queueMicrotask(() => {
    terminalTeardownQueued.delete(el);
    if (el.isConnected || el.disposersRan) return;
    // Flip first: `runDisposers` rethrows a disposer's error after running every one of them, and
    // the ownership interval has ended either way.
    el.disposersRan = true;
    el.runDisposers();
  });
}

/**
 * Register a disposer per {@link DefineViewHost.addDisposer}. Pushes to the pending collection
 * while the element's ownership interval is open; between its terminal teardown and its next
 * connect (`disposersRan`), a registration (a straggling async `.then` resolving post-disconnect)
 * has nothing left to wait for, so it runs immediately rather than being dropped or leaking. The
 * counterpart of `requestUpdate()`'s post-disconnect straggler guard, though the outcome differs
 * (it runs now instead of being a no-op) because a disposer, unlike a render, has real cleanup work
 * to do.
 */
function addViewDisposer<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(el: ViewElement<S, P, R, E, C>, dispose: Dispose): void {
  if (el.disposersRan) {
    dispose();
    return;
  }
  el.disposers.push(dispose);
}

/**
 * Run every currently registered disposer once, then clear the collection so a later call (a second
 * disconnect, an HMR teardown ahead of a fresh registration generation, or a failed-setup cleanup
 * in `deriveState`) is a safe no-op rather than a double-dispose. Isolates each disposer's own
 * throw so one failing disposer does not prevent its siblings from running: errors are collected,
 * then rethrown (as an `AggregateError` when more than one throws), like `ControllerRegistry`'s
 * controller-hook error isolation.
 */
function runDisposers(disposers: Dispose[]): void {
  if (disposers.length === 0) return;
  const toRun = [...disposers];
  disposers.length = 0;
  const errors: unknown[] = [];
  for (const dispose of toRun) {
    try {
      dispose();
    } catch (err) {
      errors.push(err);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, `${errors.length} disposer(s) threw during teardown`);
  }
}

/**
 * Dispatch one of the definition's declared events. See {@link DefineViewHost.emit}.
 *
 * The undeclared-name branch is the JS-consumer safety net (a TS caller cannot reach it). It
 * follows this package's fail-loud-dev / fail-soft-prod policy, the same split `handleInvalidAttr`
 * applies to a malformed attribute, because a dispatch that silently does nothing in production is
 * worse than one that logs, and a throw in production would take down a page over a listener that
 * may have no subscribers anyway.
 */
function emitDeclaredEvent(
  el: HTMLElement,
  def: Pick<ViewInputDefinition<ViewProps>, 'eventDeclarationOf' | 'viewName'>,
  type: string,
  value: unknown
): boolean {
  const declaration = def.eventDeclarationOf.get(type);
  if (declaration === undefined) {
    const message =
      `defineView("${def.viewName}"): emit("${type}") — that event is not declared in this ` +
      `definition's \`events\` option, so it has no dispatch contract to build from.`;
    // not-ui-text: a diagnostic
    const fix =
      `Fix: add "${type}" to the definition's \`events\` option, or emit a declared name. ` +
      `See: ${UNDECLARED_EVENT.url}.`;
    if (!isProductionEnvironment()) throw new Error(`[${UNDECLARED_EVENT.code}] ${message} ${fix}`);
    emitDiagnostic({
      code: UNDECLARED_EVENT.code,
      message: `${message} The event was not dispatched. ${fix}`,
      nodeName: def.viewName,
      severity: 'warn',
    });
    return true;
  }
  return el.dispatchEvent(
    new CustomEvent(type, {
      bubbles: declaration.bubbles ?? true,
      cancelable: declaration.cancelable ?? false,
      composed: declaration.composed ?? true,
      detail: value ?? null,
    })
  );
}
