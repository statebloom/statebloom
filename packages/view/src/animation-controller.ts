// The single import site for Motion One (`motion`) in the codebase. Every spring/gesture/enter-exit
// animation in the view layer runs through this controller, so no primitive, view, or the
// `AnimatePresence`-equivalent (`animate-presence-controller.ts`) imports `motion` directly, the
// same rule `anchor-controller.ts` applies to `@floating-ui/dom`. When the animation engine is
// swapped (WAAPI directly, a different library, or CSS-only), the change happens inside this file
// and no consumer changes. The keyframe, transition and playback types consumers need
// (`DOMKeyframesDefinition`, `AnimationOptions`, …) are StateBloom's own, declared below, so callers
// never `import … from 'motion'` and this package's `.d.ts` files never import Motion's.
//
// It is a `ReactiveController` per ADR-0006 (member names match Lit's for structural interop): attach
// it to a `ReactiveControllerHost` and its `hostDisconnected` cancels every in-flight animation and
// removes every gesture binding. It also works standalone (pass `host: null`) for plain behavioral
// custom elements that are not themselves hosts; those call `stop()` from their own
// `disconnectedCallback`. Either way, one place owns Motion One's lifecycle.
//
// Reduced motion and testability share one guard: `#run` short-circuits to an already-resolved
// "finished" handle when `prefersReducedMotion()` is true or, with the real engine, the target has
// no `Element.animate` (WAAPI). That one check (a) honors the global `prefers-reduced-motion`
// policy, (b) lets the controller run under jsdom/happy-dom (jsdom implements no WAAPI; happy-dom
// does from version 21), and (c) degrades gracefully in any non-WAAPI environment. An injectable
// `AnimationEngine` (constructor option) is the second seam: a test injects a deterministic engine to
// drive the `finished` promise on command, like `AnchorController`'s injectable `AnchorEngine`.

import { animate, hover, press } from './animation-engine.js';
import { prefersReducedMotion } from './environment.js';
import { MOTION_DURATION_BASE, MOTION_EASE_STANDARD } from './motion-tokens.js';
import type { ReactiveController, ReactiveControllerHost } from './reactive-controller.js';

// The type surface: StateBloom's own subset of Motion's option, keyframe and playback types, not a
// re-export of Motion's. A re-export makes every importer of this entry type-check Motion's
// `.d.ts` files, which reference `HTMLWebViewElement` (absent from TypeScript's `DOM` lib), so the
// import failed under `skipLibCheck: false` (`lib-check.node.test.ts`). Each type below is assignable to
// Motion's type of the same name; `defaultAnimationEngine` passing them straight to Motion's
// functions is what checks that.

/** One keyframe value: a number, or a string such as `'10px'`, `'50%'` or `'red'`. */
export type AnimationKeyframeValue = number | string;

/** One property's keyframes: a target value, or a list of keyframes where `null` means "the
 * current value". */
export type AnimationValueKeyframes = AnimationKeyframeValue | Array<AnimationKeyframeValue | null>;

/** Keyframes for an element, keyed by camelCase CSS property (`opacity`, `backgroundColor`), Motion's
 * transform shorthands (`x`, `y`, `scale`, `rotate`, …) or a CSS custom property (`'--offset'`). */
export interface DOMKeyframesDefinition {
  [property: string]: AnimationValueKeyframes;
}

/** A cubic bezier as four control-point numbers. */
export type AnimationBezier = readonly [number, number, number, number];

/** An easing: a cubic bezier, one of Motion's named easings, or a function from progress (0 to 1) to
 * eased progress. */
export type AnimationEasing =
  | AnimationBezier
  | 'linear'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'circIn'
  | 'circOut'
  | 'circInOut'
  | 'backIn'
  | 'backOut'
  | 'backInOut'
  | 'anticipate'
  | ((progress: number) => number);

/** A transition for {@link AnimationController.animate}: Motion's options for a tween or a spring.
 * Times are in seconds. */
export interface AnimationOptions {
  /** Spring: 0 for no overshoot, 1 for a lot. */
  bounce?: number;
  damping?: number;
  delay?: number;
  duration?: number;
  ease?: AnimationEasing | AnimationEasing[];
  mass?: number;
  repeat?: number;
  repeatDelay?: number;
  repeatType?: 'loop' | 'reverse' | 'mirror';
  restDelta?: number;
  restSpeed?: number;
  stiffness?: number;
  /** The offset (0 to 1) of each keyframe, when they are not evenly spaced. */
  times?: number[];
  /** `'tween'` (the default) runs over `duration` with `ease`; `'spring'` uses the spring fields. */
  type?: 'tween' | 'spring';
  velocity?: number;
  /** Spring: the time the spring takes to visually reach its target, in seconds. */
  visualDuration?: number;
}

/** The part of a running animation the controller uses: `stop()` and the `finished` promise. */
export interface AnimationPlaybackControls {
  readonly finished: Promise<unknown>;
  stop(): void;
}

/** Called when a press ends: `info.success` is false when the pointer left the element first. */
export type OnPressEndEvent = (event: PointerEvent, info: { success: boolean }) => void;
/** Called when a press starts; may return the handler for its end. */
export type OnPressStartEvent = (element: Element, event: PointerEvent) => OnPressEndEvent | void;
/** Called when a hover ends. */
export type OnHoverEndEvent = (event: PointerEvent) => void;
/** Called when a hover starts; may return the handler for its end. */
export type OnHoverStartEvent = (element: Element, event: PointerEvent) => OnHoverEndEvent | void;

/** Default spring bounce: a calm, low-overshoot spring that matches the tokens' restrained ease. */
export const DEFAULT_SPRING_BOUNCE = 0.2;

/**
 * The Motion One functions the controller depends on, behind an interface so tests inject a
 * deterministic fake (jsdom implements no WAAPI, so the real `animate()` cannot run and the
 * real `press`/`hover` cannot be exercised). Production always uses the real functions (the
 * module-level {@link defaultAnimationEngine}); this is a test seam and never a public strategy
 * option, because the single-import-site rule keeps Motion One an implementation detail of this
 * file.
 */
export interface AnimationEngine {
  animate(
    element: Element,
    keyframes: DOMKeyframesDefinition,
    options: AnimationOptions
  ): AnimationPlaybackControls;
  hover(element: Element, onHoverStart: OnHoverStartEvent): () => void;
  press(element: Element, onPressStart: OnPressStartEvent): () => void;
}

/** The real engine: the only place Motion One's `animate`/`press`/`hover` are referenced. */
export const defaultAnimationEngine: AnimationEngine = { animate, hover, press };

/** Physics knobs for {@link AnimationController.spring}. All optional; unset ones fall back to the
 * token-derived defaults ({@link MOTION_DURATION_BASE} visual duration, {@link
 * DEFAULT_SPRING_BOUNCE}). */
export interface SpringConfig {
  bounce?: number;
  damping?: number;
  mass?: number;
  stiffness?: number;
  velocity?: number;
  visualDuration?: number;
}

/** Construction options for {@link AnimationController}. */
export interface AnimationControllerOptions {
  /** Default transition applied to `animate()` calls that pass none. Defaults to the base token
   * timing ({@link MOTION_DURATION_BASE} + {@link MOTION_EASE_STANDARD}). */
  defaults?: AnimationOptions;
  /** Test seam: inject a deterministic engine. Defaults to the real Motion One functions. */
  engine?: AnimationEngine;
}

/** Handle for a running animation: `finished` resolves when the animation completes (or is
 * cancelled), `cancel()` stops it immediately. `finished` never rejects: a cancelled animation
 * resolves, so callers awaiting it (e.g. the exit-then-remove chain) are never left hanging. */
export interface AnimationHandle {
  /** Stop the animation at its current state and drop it from the controller's pending set. */
  cancel(): void;
  /** Resolves when the animation completes or is cancelled/short-circuited. Never rejects. */
  readonly finished: Promise<void>;
}

/** Build a Motion One spring transition from a {@link SpringConfig}, filling unset knobs from the
 * token-derived defaults. Exported so a consumer can compose a spring transition and hand it to a
 * plain `animate()` call without importing `motion` itself. */
export function springTransition(config: SpringConfig = {}): AnimationOptions {
  const { visualDuration, bounce, damping, mass, stiffness, velocity } = config;
  return {
    type: 'spring',
    visualDuration: visualDuration ?? MOTION_DURATION_BASE,
    bounce: bounce ?? DEFAULT_SPRING_BOUNCE,
    ...(damping !== undefined ? { damping } : {}),
    ...(mass !== undefined ? { mass } : {}),
    ...(stiffness !== undefined ? { stiffness } : {}),
    ...(velocity !== undefined ? { velocity } : {}),
  };
}

/**
 * Runs spring/tween animations and binds pointer gestures through Motion One, behind one owned
 * lifecycle. `animate()` (tween) and `spring()` return an {@link AnimationHandle};
 * `press()`/`hover()` return a cleanup function and are also torn down on
 * `hostDisconnected`/`stop()`, so a teardown mid-gesture cannot leak Motion One's listeners.
 *
 * Reduced motion and missing WAAPI both go through {@link AnimationController.#run}'s single guard:
 * the animation is skipped and an already-resolved handle returned, so the controller resolves as a
 * no-op rather than crashing or leaving a promise pending (this also keeps it runnable under
 * jsdom).
 */
export class AnimationController implements ReactiveController {
  readonly #engine: AnimationEngine;
  readonly #defaults: AnimationOptions;
  /** In-flight animations mapped to the settle callback that resolves their handle's `finished`, so
   * `stop()`/`hostDisconnected` can cancel them all and release every awaiting caller. */
  readonly #animations = new Map<AnimationPlaybackControls, () => void>();
  /** Live gesture cleanups, so `stop()`/`hostDisconnected` can remove every binding. */
  readonly #gestures = new Set<() => void>();

  constructor(host: ReactiveControllerHost | null, options: AnimationControllerOptions = {}) {
    this.#engine = options.engine ?? defaultAnimationEngine;
    this.#defaults = options.defaults ?? {
      duration: MOTION_DURATION_BASE,
      ease: [...MOTION_EASE_STANDARD],
    };
    host?.addController(this);
  }

  hostDisconnected(): void {
    this.stop();
  }

  /** Number of animations currently in flight (0 whenever a call short-circuited). */
  get pending(): number {
    return this.#animations.size;
  }

  /**
   * Tween `el` to `keyframes` over `transition` (default: the base token timing). Returns a handle
   * whose `finished` resolves on completion. Returns a resolving no-op handle under reduced motion
   * or in a non-WAAPI environment (see {@link AnimationController.#run}).
   */
  animate(
    el: Element,
    keyframes: DOMKeyframesDefinition,
    transition?: AnimationOptions
  ): AnimationHandle {
    return this.#run(el, (engine) => engine.animate(el, keyframes, transition ?? this.#defaults));
  }

  /**
   * Spring `el` to `keyframes`. Convenience over `animate()` that forces a Motion One spring
   * transition composed from `config` + the token-derived defaults.
   */
  spring(
    el: Element,
    keyframes: DOMKeyframesDefinition,
    config: SpringConfig = {}
  ): AnimationHandle {
    const transition = springTransition(config);
    return this.#run(el, (engine) => engine.animate(el, keyframes, transition));
  }

  /**
   * Bind a press gesture. Motion One's `press` filters secondary/multitouch pointers and is
   * keyboard-accessible (Enter). Returns a cleanup that removes this one binding (idempotent); the
   * binding is also removed on `stop()`/`hostDisconnected`. Not gated by reduced motion: a gesture
   * is an input binding.
   */
  press(el: Element, onPressStart: OnPressStartEvent): () => void {
    return this.#bindGesture((engine) => engine.press(el, onPressStart));
  }

  /**
   * Bind a hover gesture. Returns a cleanup that removes this one binding (idempotent); the binding
   * is also removed on `stop()`/`hostDisconnected`.
   */
  hover(el: Element, onHoverStart: OnHoverStartEvent): () => void {
    return this.#bindGesture((engine) => engine.hover(el, onHoverStart));
  }

  /** Cancel every in-flight animation and remove every gesture binding. Idempotent: safe to call
   * when nothing is active. `hostDisconnected` delegates here. */
  stop(): void {
    // Snapshot first: a settle callback deletes its own entry from #animations mid-loop.
    const animations = [...this.#animations];
    for (const [controls, settle] of animations) {
      controls.stop();
      settle();
    }
    for (const cleanup of this.#gestures) cleanup();
    this.#gestures.clear();
  }

  /**
   * The one path every animation passes through. Short-circuits to an already-resolved handle when
   * reduced motion is preferred or, for the real engine only, the target has no WAAPI
   * (`Element.animate`). An injected engine is assumed able to run in this environment (that is why
   * a test injects one), so the WAAPI feature-detect is skipped for it; reduced motion is honored
   * for every engine. The short-circuit still returns a promise that resolves on the next
   * microtask, so a caller that chains removal off `finished` (the AnimatePresence exit path) keeps
   * exit-before-removal ordering even when nothing animated.
   */
  #run(el: Element, make: (engine: AnimationEngine) => AnimationPlaybackControls): AnimationHandle {
    if (prefersReducedMotion() || !this.#canAnimate(el)) {
      return { finished: Promise.resolve(), cancel: () => {} };
    }
    const controls = make(this.#engine);
    // Motion's `stop()` cancels the underlying WAAPI animation, which fires no `finish`, so
    // `controls.finished` alone never settles after a cancel. `finished` therefore resolves from this
    // per-handle deferred, settled by natural completion/rejection, `cancel()` and `stop()` alike.
    // Settling is idempotent and always drops the animation from the pending set.
    let settle: () => void = () => {};
    const finished = new Promise<void>((resolve) => {
      settle = () => {
        this.#animations.delete(controls);
        resolve();
      };
    });
    this.#animations.set(controls, settle);
    controls.finished.then(settle, settle);
    return {
      finished,
      cancel: () => {
        controls.stop();
        settle();
      },
    };
  }

  /** True iff an animation may run on `el`: an injected engine always may (injecting it opts in);
   * the real engine needs WAAPI (`Element.animate`), which jsdom lacks. */
  #canAnimate(el: Element): boolean {
    if (this.#engine !== defaultAnimationEngine) return true;
    return typeof el.animate === 'function';
  }

  /** Register a gesture cleanup and return an idempotent unbinder that also drops it from the set. */
  #bindGesture(make: (engine: AnimationEngine) => () => void): () => void {
    const cleanup = make(this.#engine);
    this.#gestures.add(cleanup);
    return () => {
      if (this.#gestures.delete(cleanup)) cleanup();
    };
  }
}
