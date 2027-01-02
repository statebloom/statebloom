// Drawer/Sheet primitive: a modal panel that slides in from a viewport edge,
// `openDrawer(options) => DrawerHandle`. It follows `dialog.ts` (the open/update/dispose seam,
// `dialogBody()`, the `tag` rule) and adds an edge placement and a direction-aware enter/exit
// animation; `@statebloom/view`'s `DialogElement` owns the modal contract. Design reasoning:
// packages/ui/DESIGN.md, "drawer.ts".
//
// Rules:
//   - Anchor naming: `placement` is logical, `'inline-start' | 'inline-end' | 'block-end'`, never
//     left/right/bottom. The resting position mirrors through logical insets; `'block-end'` is the
//     physical bottom, and there is no `'block-start'`.
//   - The slide is a physical `translateX()`, so `drawerEnterKeyframes()` reads
//     `resolveTextDirection(element)`. Enter and exit keyframes both come from
//     `drawerSlideTransforms()`, so their mirroring cannot drift apart. Keep that decision a pure,
//     exported function: jsdom cannot run the animation.
//   - One primitive with a `placement` axis, not a Drawer/Sheet split. A gesture is an option here
//     (`swipeable`), not a second primitive. `DialogElement` does the swiping; what slides here is then its
//     `[data-dialog-surface]`, and a drawer swiped off the screen closes without the exit slide.
//   - `size` reuses `DialogSize`'s steps: a width cap on the inline axis, a height cap combined with
//     the viewport limit on the block axis. Only the edge away from the viewport is rounded.
//   - Motion: enter and exit are one native `Element.animate()` slide each (`slide()`), timed by the
//     base motion token, never a CSS transition.
//     Under `prefers-reduced-motion: reduce` a short fade runs in place of the slide (ADR-0049). An exit
//     that interrupts the enter starts from the position or opacity showing then. With no
//     `Element.animate` nothing runs and the slide's promise is already resolved. Exit runs in the
//     overlay's `beforeClose`, so the dialog stays open, painted and focus-trapped until the slide ends.
//     A native close the drawer did not start (`<form
//     method="dialog">`, script calling `dialog.close()`) skips the exit slide and calls `onClose` at
//     once: the surface is already hidden.
//   - No `transform` outlives a slide. A transformed element is the containing block of its
//     `position: fixed` descendants, so fixed content in an open drawer would sit against the
//     drawer, not the viewport. The slide uses the default `fill: 'none'`, so its effect ends with
//     it and nothing is written to the surface's style; the resting position is the untransformed
//     one.
//   - Tag ownership, body and footer are `dialog.ts`'s: `DrawerOptions extends DialogOptions` with a
//     required `placement`.
//   - No tone axis, no `h-*` on a text-bearing node, no `aria-live`.
import { resolveTextDirection, type TextDirection } from '@statebloom/view';
import {
  MOTION_DURATION_BASE,
  MOTION_DURATION_FAST,
  MOTION_EASE_STANDARD,
} from '@statebloom/view/element';
import type { DialogElement } from '@statebloom/view/overlays';
import type { DialogOptions } from './dialog.js';
import { openOverlay } from './overlay-options.js';

/** Edge to slide in from. See packages/ui/DESIGN.md, "drawer.ts", for why this is
 * writing-direction-relative rather than physical `left`/`right`. */
export type DrawerPlacement = 'block-end' | 'inline-end' | 'inline-start';

/** Options for `openDrawer()`. */
export interface DrawerOptions extends DialogOptions {
  /**
   * Edge to slide in from. Required, with no default, so every call site states the anchor
   * explicitly rather than inheriting an arbitrary "most common" choice: a navigation drawer, a
   * filter panel, and a mobile action sheet have different natural anchors, and picking one as a
   * silent default would be an opinion the consumer did not ask for (§"compatibility" tenet).
   *
   * `'inline-start'`/`'inline-end'` mirror under `dir="rtl"`; `'block-end'` anchors to the physical
   * bottom edge and does not depend on direction. Rationale: packages/ui/DESIGN.md.
   */
  readonly placement: DrawerPlacement;
  /**
   * Lets a finger swipe the drawer out through its edge, which closes it as Escape does. The close button
   * stays, for everyone who cannot swipe. In a drawer that scrolls, pulling on from the top of the content of
   * a `'block-end'` one swipes it. Under `prefers-reduced-motion: reduce` the drawer does not follow the
   * finger and fades out after the swipe. A `persistent` drawer cannot be swiped, so give a form that would
   * lose what was typed that option too. Read when the drawer opens.
   */
  readonly swipeable?: boolean;
}

/** Imperative handle over an open drawer, identical to `dialog.ts`'s `DialogHandle`. */
export interface DrawerHandle {
  /** Close the drawer, restore focus, cancel any in-flight enter or exit animation, and remove the
   * element. Does not fire `onClose`. Idempotent. Called during an exit animation it removes the node
   * immediately rather than waiting for the slide: a caller tearing down explicitly wants the drawer
   * gone now. */
  dispose: () => void;
  /** Merge new options and show them at the end of the current task, without playing the enter
   * animation again. Does nothing after `dispose()`. */
  update: (partial: Partial<DrawerOptions>) => void;
}

const OFFSCREEN = '100%';

/** The two ends of one animated property, first to last. */
type Ends<T = string> = [from: T, to: T];

/**
 * The two ends of a drawer's slide, for one placement in one writing direction: `offscreen` is the
 * parked position beyond the anchored edge, `resting` the in-view position. Enter reads them one way,
 * exit the other, which makes "the exit is the mirror of the enter" a structural property of this
 * module rather than two hand-written switches that can drift apart.
 *
 * `block-end` never depends on direction; only the inline axis is direction-sensitive
 * (design-system-authoring.md §5j rule 4). `inline-start`/`inline-end` invert under `'rtl'` because the
 * visual edge they resolve to swaps. The per-axis `resting` value is spelled `translateY(0)` on the
 * block axis and `translateX(0)` on the inline axis (rather than one shared identity transform) because
 * a keyframe list that switches axis mid-animation is not the same declaration to the engine.
 */
function drawerSlideTransforms(
  placement: DrawerPlacement,
  direction: TextDirection
): { offscreen: string; resting: string } {
  switch (placement) {
    case 'block-end':
      return { offscreen: `translateY(${OFFSCREEN})`, resting: 'translateY(0)' };
    case 'inline-start':
      return direction === 'rtl'
        ? { offscreen: `translateX(${OFFSCREEN})`, resting: 'translateX(0)' }
        : { offscreen: `translateX(-${OFFSCREEN})`, resting: 'translateX(0)' };
    case 'inline-end':
      return direction === 'rtl'
        ? { offscreen: `translateX(-${OFFSCREEN})`, resting: 'translateX(0)' }
        : { offscreen: `translateX(${OFFSCREEN})`, resting: 'translateX(0)' };
  }
}

/**
 * Pure placement+direction → enter keyframes (exported for `drawer.a11y.test.ts`'s RTL mirroring proof;
 * see the file header's anchor-naming note on why this is a pure, independently testable function
 * rather than inline logic: the animation is unobservable under jsdom, which implements no WAAPI, so
 * `slide()` runs nothing there).
 *
 * `block-end` never depends on direction; only the inline axis is direction-sensitive
 * (design-system-authoring.md §5j rule 4). `inline-start`/`inline-end` invert under `'rtl'` because the
 * visual edge they resolve to swaps.
 */
export function drawerEnterKeyframes(
  placement: DrawerPlacement,
  direction: TextDirection
): { transform: Ends } {
  const { offscreen, resting } = drawerSlideTransforms(placement, direction);
  return { transform: [offscreen, resting] };
}

/**
 * Pure placement+direction → exit keyframes: {@link drawerEnterKeyframes} read backwards, by
 * construction. The drawer slides back out through the same edge it came in by, so the same RTL
 * mirroring holds without a second direction decision to keep in sync.
 *
 * It plays while the overlay's `beforeClose` holds the `<dialog>` open and painted; without
 * that hook the surface would be `display: none` before any code here could run. Exported for the
 * same reason as its enter counterpart: the engine cannot be observed under jsdom, so the keyframe
 * decision is what unit tests can pin.
 */
export function drawerExitKeyframes(
  placement: DrawerPlacement,
  direction: TextDirection
): { transform: Ends } {
  const { offscreen, resting } = drawerSlideTransforms(placement, direction);
  return { transform: [resting, offscreen] };
}

/** The base motion token (`--transition-duration-base`, `--ease-standard`) as Web Animations
 * timing, the one the virtual list's re-rank slide uses too. */
const SLIDE_TIMING: KeyframeAnimationOptions = {
  duration: MOTION_DURATION_BASE * 1000,
  easing: `cubic-bezier(${MOTION_EASE_STANDARD.join(', ')})`,
};

/** The fade that stands in for a slide under reduced motion. The fast token, since a close waits for it. */
const FADE_TIMING: KeyframeAnimationOptions = {
  ...SLIDE_TIMING,
  duration: MOTION_DURATION_FAST * 1000,
};

/** The slide a drawer is running, if any: enter and exit share it, so a new slide or `dispose()`
 * cancels the one in flight instead of letting two fight over `transform`. */
interface SlideState {
  animation: Animation | undefined;
}

// Runs one slide on `surface`, or `fade` (the opacity it starts and ends at) under reduced motion,
// in place of the drawer's slide in flight. One that takes over from a slide still running starts
// from what shows at that moment, not from its own first end (ADR-0049 §2): the value is read before
// the cancel, which drops it. With no `Element.animate` (jsdom) nothing runs, nothing is
// written, and the promise is already resolved, so a close waiting on it still happens.
// The promise resolves when the slide finishes or
// is cancelled and never rejects (a cancelled `Animation.finished` rejects with an `AbortError`), so
// the close that waits on an exit never hangs; it never waits on a frame either, which a hidden tab
// does not deliver.
function slide(
  surface: HTMLElement,
  state: SlideState,
  keyframes: { transform: Ends },
  fade: Ends<number>
): Promise<void> {
  if (typeof surface.animate !== 'function') {
    return Promise.resolve();
  }
  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const property = reducedMotion ? 'opacity' : 'transform';
  const [start, to]: Ends<number | string> = reducedMotion ? fade : keyframes.transform;
  let from = start;
  const playState = state.animation?.playState;
  if (playState === 'running' || playState === 'paused') {
    from = getComputedStyle(surface)[property];
  }
  state.animation?.cancel();
  const animation = surface.animate(
    { [property]: [from, to] },
    reducedMotion ? FADE_TIMING : SLIDE_TIMING
  );
  state.animation = animation;
  return animation.finished.then(
    () => undefined,
    () => undefined
  );
}

/** What of the drawer slides: its `<dialog>`, or the surface in the `<dialog>` of a swipeable one. */
function surfaceOf(element: DialogElement): HTMLElement | null {
  const dialog = element.querySelector('dialog');
  // By its depth, since a dialog in the body has a surface too.
  return dialog?.querySelector(':scope > * > * > [data-dialog-surface]') ?? dialog;
}

// Plays the enter animation on the already-opened drawer. One `SlideState` per drawer instance,
// cancelled explicitly from the handle's `dispose()` (this module is an imperative factory, not a
// component, so there is no lifecycle callback). The exit shares it (see `playExitAnimation`), so a
// close that interrupts an in-flight enter cancels the enter instead of racing it.
function playEnterAnimation(
  element: DialogElement,
  placement: DrawerPlacement,
  state: SlideState
): void {
  const surface = surfaceOf(element);
  if (surface) {
    const direction = resolveTextDirection(element);
    void slide(surface, state, drawerEnterKeyframes(placement, direction), [0, 1]);
  }
}

// The exit animation, run through the overlay's `beforeClose`, which holds the `<dialog>` open
// (and therefore painted, since its display utilities are `[open]`-gated) until this resolves. Without
// WAAPI the promise is already resolved, so the close still happens, just with no visible slide.
//
// Nothing here removes the animated element: it is inside the overlay, while the node
// that must eventually leave is the `<sb-dialog>` host, and removing it is the caller's `dispose()`
// (via `onClose`), which `DialogElement` orchestrates. The order is: animation completes, then the
// dialog closes, then `onClose` removes the node.
//
// If the enter animation is still in flight (a drawer dismissed while it is still sliding in),
// `slide()` takes over from it: the exit starts where the enter had got to.
function playExitAnimation(
  element: DialogElement,
  placement: DrawerPlacement,
  state: SlideState
): Promise<void> {
  const surface = surfaceOf(element);
  if (!surface) {
    return Promise.resolve();
  }
  const direction = resolveTextDirection(element);
  return slide(surface, state, drawerExitKeyframes(placement, direction), [1, 0]);
}
/**
 * Open a slide-in drawer/sheet anchored to a viewport edge. Options-first (§3); returns a
 * {@link DrawerHandle}:
 *
 * ```ts
 * const handle = openDrawer({
 *   placement: 'inline-end',
 *   heading: 'Filters',
 *   body: filterForm(),
 *   actions: [
 *     { label: 'Reset', variant: 'outline', onSelect: reset },
 *     { label: 'Apply', variant: 'primary', onSelect: () => { apply(); handle.dispose(); } },
 *   ],
 *   onClose: () => handle.dispose(),
 * });
 * ```
 *
 * See the file header for the logical anchor-naming (instead of physical names), sizing, rounding, and motion
 * decisions, and for why this is one primitive with a `placement` axis rather than a separate
 * Drawer/Sheet split.
 */
export function openDrawer(options: DrawerOptions): DrawerHandle {
  const slideState: SlideState = { animation: undefined };
  const { element, handle } = openOverlay(options, (overlay, { placement, swipeable }) => {
    overlay.placement = placement;
    overlay.swipeable = swipeable ?? false;
    // Always there: sliding in and then vanishing at once would be a defect. Set with the placement, so an
    // `update({ placement })` slides out through the edge the drawer rests against.
    overlay.beforeClose = () => playExitAnimation(overlay, placement, slideState);
  });
  playEnterAnimation(element, options.placement, slideState);

  return {
    ...handle,
    dispose: (): void => {
      slideState.animation?.cancel();
      handle.dispose();
    },
  };
}

/**
 * Open a slide-in drawer/sheet anchored to a viewport edge. Options-first (§3); returns a
 * {@link DrawerHandle}:
 *
 * ```ts
 * const handle = openDrawer({
 *   placement: 'inline-end',
 *   heading: 'Filters',
 *   body: filterForm(),
 *   actions: [
 *     { label: 'Reset', variant: 'outline', onSelect: reset },
 *     { label: 'Apply', variant: 'primary', onSelect: () => { apply(); handle.dispose(); } },
 *   ],
 *   onClose: () => handle.dispose(),
 * });
 * ```
 *
 * See the file header for the logical anchor-naming (instead of physical names), sizing, rounding, and motion
 * decisions, and for why this is one primitive with a `placement` axis rather than a separate
 * Drawer/Sheet split.
 */
