// Swiping a drawer away (`swipeable` of `<sb-dialog>`). Internal: not re-exported from `overlays/index.ts`.
// The reasoning is in packages/view/DESIGN.md, "overlays/dialog.ts".
//
//   - The browser's own scrolling is the gesture. The scroller has two snap points: the stage, which holds
//     the drawer, and an empty one beyond the drawer's edge. Once the drawer has left the screen, it closes.
//     The empty one is as long as the way the drawer goes, so that half of that way is where it turns.
//   - Only a finger moves it. A wheel, a key or a screen reader that scrolls on past the end of the content
//     would move the scroller too, and is taken back.
//   - Under reduced motion the style sheet holds the scroller still, and a swipe is read from where the
//     finger went down and where it went up (ADR-0049 §8).
import { prefersReducedMotion } from '../environment.js';
import { resolveTextDirection } from '../text-direction.js';
import type { DialogPlacement } from './dialog.js';

/** How far a finger has to go, in px, to close a drawer that does not follow it. */
const SWIPE_DISTANCE = 60;

export interface Swipe {
  /** Stops watching. */
  dispose(): void;
  /** The height in px that an on-screen keyboard covers. */
  keyboard(): number;
  /** Puts the drawer where it rests, at once. Call it when that place has changed. */
  rest(): void;
}

/** Whether a swipe that starts on `target` is not for the drawer around it: on a field, on something that
 * handles its own gestures or scrolls sideways, or, for a swipe `down`, in content that is scrolled. */
function isForContent(target: Element, stage: Element, down: boolean): boolean {
  if (target.closest('input, textarea, select, [contenteditable]')) return true;
  for (let box: Element | null = target; box !== null && box !== stage; box = box.parentElement) {
    if (down && box.scrollTop > 0) return true;
    const { overflowX, touchAction } = getComputedStyle(box);
    if (box.scrollWidth > box.clientWidth + 1 && /auto|scroll/.test(overflowX)) return true;
    if (!/auto|manipulation/.test(touchAction)) return true;
  }
  return false;
}

/**
 * Lets a finger swipe `surface` out of the scroller around it, and puts it where it rests.
 *
 * `dismiss` is called when the user has swiped it away, with whether it has left the screen already. The
 * drawer goes back to its place when that did not close it. `keyboardChanged` gets the height in px that an
 * on-screen keyboard covers, which the stage leaves free.
 *
 * `undefined` without `IntersectionObserver` (jsdom), where there is no layout to scroll either.
 */
export function createSwipe(
  surface: HTMLElement,
  placement: () => DialogPlacement,
  dismiss: (gone: boolean) => void,
  keyboardChanged: (height: number) => void
): Swipe | undefined {
  if (typeof IntersectionObserver === 'undefined') return undefined;
  const stage = surface.parentElement!;
  const scroller = stage.parentElement!;
  const scrim = scroller.previousElementSibling as HTMLElement;
  const empty = scroller.firstElementChild as HTMLElement;
  const viewport = window.visualViewport;
  /** Whether the last input in the scroller was a finger. What it set in motion goes on after it is up. */
  let touched = false;
  /** Where the finger of a swipe that is read from its ends went down. */
  let start: { readonly x: number; readonly y: number } | undefined;
  let keyboard = 0;
  /** The way the drawer goes from where it rests until it has left the screen, in px. */
  let way = 0;
  /** Which way the scroll position goes meanwhile: down to 0, or up for a drawer that leaves to the left. */
  let outwards = 1;

  /** How far the drawer is out, in px, along the one axis the scroller has. Negative where iOS bounces. */
  const travelled = (): number =>
    outwards * (stage.offsetTop - scroller.scrollTop + stage.offsetLeft - scroller.scrollLeft);
  const rest = (): void => {
    // By the offsets, which leave out the transform of an enter animation.
    const edge = placement();
    outwards = 1;
    if (edge === 'block-end') {
      way = stage.offsetTop + stage.offsetHeight - surface.offsetTop;
    } else if ((edge === 'inline-end') === (resolveTextDirection(scroller) === 'ltr')) {
      way = stage.offsetLeft + stage.offsetWidth - surface.offsetLeft;
    } else {
      way = surface.offsetLeft + surface.offsetWidth - stage.offsetLeft;
      outwards = -1;
    }
    empty.style.flexBasis = `${way}px`;
    scroller.scrollTo({ behavior: 'instant', left: stage.offsetLeft, top: stage.offsetTop });
    scrim.style.opacity = '';
  };
  const close = (gone: boolean): void => {
    dismiss(gone);
    if (gone) rest();
  };

  const scrolled = (): void => {
    const distance = travelled();
    // Within a pixel, since the offsets are rounded and the scroll position is not.
    if (distance > 1 && !touched) {
      rest();
      return;
    }
    scrim.style.opacity = String(1 - distance / way);
  };
  const touchStarted = (event: TouchEvent): void => {
    touched = true;
    const [touch] = event.touches;
    start =
      touch !== undefined &&
      event.touches.length === 1 &&
      prefersReducedMotion() &&
      // Zoomed in, a finger pans the page.
      (viewport?.scale ?? 1) === 1 &&
      !isForContent(event.target as Element, stage, placement() === 'block-end')
        ? // Copied, since Safari has used one `Touch` for all events of a finger.
          { x: touch.clientX, y: touch.clientY }
        : undefined;
  };
  const touchEnded = (event: TouchEvent): void => {
    const from = start;
    const to = event.changedTouches[0];
    start = undefined;
    if (from === undefined || to === undefined) return;
    const right = to.clientX - from.x;
    const down = to.clientY - from.y;
    const edge = placement();
    const towardsEnd = resolveTextDirection(scroller) === 'rtl' ? -right : right;
    const [along, across] =
      edge === 'block-end'
        ? [down, right]
        : [edge === 'inline-end' ? towardsEnd : -towardsEnd, down];
    if (along > SWIPE_DISTANCE && along > Math.abs(across)) close(false);
  };
  const otherInput = (): void => {
    touched = false;
  };
  // The keyboard of a phone covers the page and does not resize it.
  const resized = (): void => {
    if (viewport === null) return;
    const height = Math.max(
      0,
      Math.round(scroller.clientHeight - viewport.height * viewport.scale)
    );
    if (height === keyboard) return;
    keyboard = height;
    stage.style.paddingBottom = `${height}px`;
    keyboardChanged(height);
    rest();
  };

  // It reports the drawer when less than a hundredth of it is left: one that only touches the edge of the
  // scroller still counts as intersecting. An exit animation of the drawer takes it off the screen without
  // scrolling.
  const observer = new IntersectionObserver(
    (entries) => {
      const left = entries.at(-1)!.intersectionRatio < 0.01;
      if (left && touched && travelled() > 1) close(true);
    },
    { root: scroller, threshold: 0.01 }
  );
  observer.observe(surface);
  // Not under a finger, which would lose the drawer.
  const sizes = new ResizeObserver(() => {
    if (travelled() <= 1) rest();
  });
  sizes.observe(surface);
  const listening = new AbortController();
  const passive = { passive: true, signal: listening.signal };
  scroller.addEventListener('scroll', scrolled, passive);
  scroller.addEventListener('touchstart', touchStarted, passive);
  scroller.addEventListener('touchend', touchEnded, passive);
  scroller.addEventListener('touchcancel', () => (start = undefined), passive);
  // On the way in, since the content may keep a key to itself.
  scroller.addEventListener('wheel', otherInput, { ...passive, capture: true });
  scroller.addEventListener('keydown', otherInput, { ...passive, capture: true });
  viewport?.addEventListener('resize', resized, passive);
  rest();

  return {
    dispose: () => {
      observer.disconnect();
      sizes.disconnect();
      listening.abort();
      stage.style.paddingBottom = '';
    },
    keyboard: () => keyboard,
    rest,
  };
}
