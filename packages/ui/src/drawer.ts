// Drawer/Sheet primitive: a modal panel that slides in from a viewport edge,
// `drawer(options) => DrawerHandle`. It follows `dialog.ts` (the open/update/destroy seam,
// `dialogBody()`, the `tag` rule) and adds an edge placement and a direction-aware enter/exit
// animation; `@statebloom/view`'s `OverlayElement` owns the modal contract. Design reasoning:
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
//   - One primitive with a `placement` axis, not a Drawer/Sheet split. Gestures or snap points would
//     be new options here, not a second primitive.
//   - `size` reuses `OverlaySize`'s steps: a width cap on the inline axis, a height cap combined with
//     the viewport limit on the block axis. Only the edge away from the viewport is rounded.
//   - Motion: enter and exit are one native `Element.animate()` slide each (`slide()`), timed by the
//     base motion token, never a CSS transition. Not `AnimationController`: for one transform tween
//     it would load `motion` and the root barrel into every page that imports `@statebloom/ui`.
//     Reduced motion is honoured as `AnimationController` honours it: under
//     `prefers-reduced-motion: reduce`, or with no `Element.animate`, nothing runs and the slide's
//     promise is already resolved. Exit runs in `OverlayConfiguration.beforeClose`, so the dialog
//     stays open, painted and focus-trapped until the slide ends. `AnimatePresenceController` is not
//     used (see `playExitAnimation()`). A native close the drawer did not start (`<form
//     method="dialog">`, script calling `dialog.close()`) skips the exit slide and calls `onClose` at
//     once: the surface is already hidden.
//   - No `transform` outlives a slide. A transformed element is the containing block of its
//     `position: fixed` descendants, so fixed content in an open drawer would sit against the
//     drawer, not the viewport. The slide uses the default `fill: 'none'`, so its effect ends with
//     it and nothing is written to the `<dialog>`'s style; the resting position is the untransformed
//     one.
//   - Tag ownership and body shape are `dialog.ts`'s: `DrawerOptions extends DialogOptions` with a
//     required `placement`.
//   - No tone axis, no `h-*` on a text-bearing node, no `aria-live`.
//
// Imports `/view`, not the root barrel, so the drawer's module graph does not reach `motion`
// (`module-graph.node.test.ts`).
import {
  MOTION_DURATION_BASE,
  MOTION_EASE_STANDARD,
  render,
  resolveTextDirection,
  tag as resolveTag,
  type TextDirection,
} from '@statebloom/view/view';
import {
  defineOverlay,
  type OverlayConfiguration,
  type OverlayElement,
} from '@statebloom/view/overlays';
import { dialogBody, type DialogOptions } from './dialog.js';
import { overlayFocusConfiguration } from './overlay-focus.js';

/** Edge to slide in from. See packages/ui/DESIGN.md, "drawer.ts", for why this is
 * writing-direction-relative rather than physical `left`/`right`. */
export type DrawerPlacement = 'block-end' | 'inline-end' | 'inline-start';

/** Options for `drawer()`. */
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
}

/**
 * Imperative handle over an open drawer, structurally identical to `dialog.ts`'s `DialogHandle` (same
 * reasoning: not a reuse of an application's `OverlayHandle`, but compatible with such a type).
 */
export interface DrawerHandle {
  /** Close the drawer, restore focus, cancel any in-flight enter or exit animation, and remove the
   * element. Does not fire `onClose` of its own accord. Idempotent. Called during an exit animation
   * it removes the node immediately rather than waiting for the slide: a caller tearing down
   * explicitly wants the drawer gone now, and the cancelled animation's `finished` still resolves so
   * nothing hangs. One exception: when an Escape/backdrop/close-button dismissal has already started
   * the exit, `OverlayElement` still calls `onClose` once its `beforeClose` hook settles, even after
   * `destroy()` (see the `beforeClose` note in `overlay-element.ts`), so keep `onClose` idempotent. */
  destroy: () => void;
  /** Merge new options and re-render in place (does not reopen an already-open drawer, and does not
   * replay the enter animation). */
  update: (partial: Partial<DrawerOptions>) => void;
}

const OFFSCREEN = '100%';

/**
 * The two ends of a drawer's slide, for one placement in one writing direction: `offscreen` is the
 * parked position beyond the anchored edge, `resting` the in-view position. Enter reads them one way,
 * exit the other, which makes "the exit is the mirror of the enter" a structural property of this
 * module rather than two hand-written switches that can drift apart.
 *
 * `block-end` never depends on direction; only the inline axis is direction-sensitive
 * (design_system_authoring.md §5j rule 4). `inline-start`/`inline-end` invert under `'rtl'` because the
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
 * (design_system_authoring.md §5j rule 4). `inline-start`/`inline-end` invert under `'rtl'` because the
 * visual edge they resolve to swaps.
 */
export function drawerEnterKeyframes(
  placement: DrawerPlacement,
  direction: TextDirection
): PropertyIndexedKeyframes {
  const { offscreen, resting } = drawerSlideTransforms(placement, direction);
  return { transform: [offscreen, resting] };
}

/**
 * Pure placement+direction → exit keyframes: {@link drawerEnterKeyframes} read backwards, by
 * construction. The drawer slides back out through the same edge it came in by, so the same RTL
 * mirroring holds without a second direction decision to keep in sync.
 *
 * It plays while `OverlayConfiguration.beforeClose` holds the `<dialog>` open and painted; without
 * that hook the surface would be `display: none` before any code here could run. Exported for the
 * same reason as its enter counterpart: the engine cannot be observed under jsdom, so the keyframe
 * decision is what unit tests can pin.
 */
export function drawerExitKeyframes(
  placement: DrawerPlacement,
  direction: TextDirection
): PropertyIndexedKeyframes {
  const { offscreen, resting } = drawerSlideTransforms(placement, direction);
  return { transform: [resting, offscreen] };
}

// `OverlayConfiguration.content` is a `Node`, not a `TemplateResult`: the same idiom as `dialog.ts`'s
// `dialogContent()`, reusing the same `dialogBody()` (a `DrawerOptions` structurally satisfies
// `DialogOptions`, which is all `dialogBody()` reads). Rendered into one persistent `display: contents`
// container per open drawer so `update()` diffs in place and keeps a half-typed field's node, value
// and focus, instead of re-instantiating the template.
function drawerContent(options: DrawerOptions, container: HTMLElement): HTMLElement {
  render(dialogBody(options), container);
  return container;
}

// Conditional spreads (rather than `field: options.field`) because `exactOptionalPropertyTypes`
// distinguishes an absent optional field from one explicitly set to `undefined`, the same discipline
// `dialog.ts`'s `toOverlayConfiguration()` uses. `placement` is always present on `DrawerOptions` (it is
// required), so it is assigned directly, never conditionally.
//
// `beforeClose` is likewise always present: a drawer always opts into the exit seam, because sliding
// in and then vanishing instantly would be a defect. It is supplied by `openDrawer()` rather than
// derived from options, since it closes over the live element and the instance's slide state.
function toOverlayConfiguration(
  options: DrawerOptions,
  beforeClose: () => Promise<void>,
  container: HTMLElement
): OverlayConfiguration {
  const content = drawerContent(options, container);
  return {
    beforeClose,
    content,
    onClose: options.onClose,
    placement: options.placement,
    title: options.title,
    ...(options.description === undefined ? {} : { description: options.description }),
    ...(options.dismissable === undefined ? {} : { dismissable: options.dismissable }),
    ...overlayFocusConfiguration(options, content),
    ...(options.size === undefined ? {} : { size: options.size }),
    ...(options.testId === undefined ? {} : { testId: options.testId }),
  };
}

/** The base motion token (`--transition-duration-base`, `--ease-standard`) as Web Animations
 * timing: the timing `AnimationController` defaults to, and the one the virtual list's re-rank
 * slide uses. */
const SLIDE_TIMING: KeyframeAnimationOptions = {
  duration: MOTION_DURATION_BASE * 1000,
  easing: `cubic-bezier(${MOTION_EASE_STANDARD.join(', ')})`,
};

/** The slide a drawer is running, if any: enter and exit share it, so a new slide or `destroy()`
 * cancels the one in flight instead of letting two fight over `transform`. */
interface SlideState {
  animation: Animation | undefined;
}

// Cancels the drawer's slide in flight, then runs one slide on `dialogEl`. Under reduced motion, or
// with no `Element.animate` (jsdom), nothing runs, nothing is written, and the promise is already
// resolved, so a close waiting on it still happens. The promise resolves when the slide finishes or
// is cancelled and never rejects (a cancelled `Animation.finished` rejects with an `AbortError`), so
// the close that waits on an exit never hangs; it never waits on a frame either, which a hidden tab
// does not deliver.
function slide(
  dialogEl: HTMLElement,
  state: SlideState,
  keyframes: PropertyIndexedKeyframes
): Promise<void> {
  state.animation?.cancel();
  state.animation = undefined;
  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion || typeof dialogEl.animate !== 'function') {
    return Promise.resolve();
  }
  const animation = dialogEl.animate(keyframes, SLIDE_TIMING);
  state.animation = animation;
  return animation.finished.then(
    () => undefined,
    () => undefined
  );
}

// Plays the enter animation on the already-opened `<dialog>`. One `SlideState` per drawer instance,
// cancelled explicitly from the handle's `destroy()` (this module is an imperative factory, not a
// component, so there is no lifecycle callback). The exit shares it (see `playExitAnimation`), so a
// close that interrupts an in-flight enter cancels the enter instead of racing it.
function playEnterAnimation(
  element: OverlayElement,
  placement: DrawerPlacement,
  state: SlideState
): void {
  const dialogEl = element.querySelector('dialog');
  if (dialogEl) {
    const direction = resolveTextDirection(element);
    void slide(dialogEl, state, drawerEnterKeyframes(placement, direction));
  }
}

// The exit animation, run through `OverlayConfiguration.beforeClose`, which holds the `<dialog>` open
// (and therefore painted, since its display utilities are `[open]`-gated) until this resolves. Under
// reduced motion or without WAAPI the promise is already resolved, so the close still happens, just
// with no visible slide.
//
// Not `AnimatePresenceController.exit()`, even though this is the AnimatePresence-shaped half of §5c:
// that helper's contract is "animate, then remove the animated element". Here the animated element is
// the `<dialog>` inside the overlay, while the node that must eventually leave is the `<sb-overlay>`
// host, and removing it is the caller's `destroy()` (via `onClose`), which `OverlayElement`
// orchestrates. Delegating removal to that controller would tear the wrong node out from under the
// overlay shell mid-close. The ordering §5c cares about holds: animation completes, then the dialog
// closes, then `onClose` removes the node.
//
// If the enter animation is still in flight (a drawer dismissed while it is still sliding in),
// `slide()` cancels it first, and the exit starts from the resting position its first keyframe
// names.
function playExitAnimation(
  element: OverlayElement,
  placement: DrawerPlacement,
  state: SlideState
): Promise<void> {
  const dialogEl = element.querySelector('dialog');
  if (!dialogEl) {
    return Promise.resolve();
  }
  const direction = resolveTextDirection(element);
  return slide(dialogEl, state, drawerExitKeyframes(placement, direction));
}

function openDrawer(options: DrawerOptions): DrawerHandle {
  const tag = options.tag ?? resolveTag('overlay');
  // Caller-invoked (never a module-load side effect), guarded and idempotent; see the file header.
  defineOverlay(tag);

  let current = options;
  const container = document.createElement('div');
  container.style.display = 'contents';
  const element = document.createElement(tag) as OverlayElement;
  document.body.append(element);
  // The slide state exists before the configuration is assigned, because the `beforeClose` hook
  // handed to the element closes over it. `current.placement` is read at close time, so an
  // `update({ placement })` slides out through the edge the drawer is resting against.
  const slideState: SlideState = { animation: undefined };
  const beforeClose = (): Promise<void> =>
    playExitAnimation(element, current.placement, slideState);
  element.messages = current.messages;
  element.configuration = toOverlayConfiguration(current, beforeClose, container);
  playEnterAnimation(element, current.placement, slideState);

  let destroyed = false;
  return {
    destroy: (): void => {
      if (destroyed) {
        return;
      }
      destroyed = true;
      slideState.animation?.cancel();
      element.dispose();
      element.remove();
    },
    update: (partial: Partial<DrawerOptions>): void => {
      if (destroyed) {
        return;
      }
      current = { ...current, ...partial };
      element.messages = current.messages;
      element.configuration = toOverlayConfiguration(current, beforeClose, container);
    },
  };
}

/**
 * Open a slide-in drawer/sheet anchored to a viewport edge. Options-first (§3); returns a
 * {@link DrawerHandle}:
 *
 * ```ts
 * const handle = drawer({
 *   placement: 'inline-end',
 *   title: 'Filters',
 *   body: filterForm(),
 *   actions: [
 *     { label: 'Reset', variant: 'outline', onSelect: reset },
 *     { label: 'Apply', variant: 'primary', onSelect: () => { apply(); handle.destroy(); } },
 *   ],
 *   onClose: () => handle.destroy(),
 * });
 * ```
 *
 * See the file header for the logical anchor-naming (instead of physical names), sizing, rounding, and motion
 * decisions, and for why this is one primitive with a `placement` axis rather than a separate
 * Drawer/Sheet split.
 */
export function drawer(options: DrawerOptions): DrawerHandle {
  return openDrawer(options);
}
