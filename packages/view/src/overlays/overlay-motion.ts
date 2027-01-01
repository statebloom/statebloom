// How an overlay comes and goes: the one enter and exit of the centred dialog and of a toast, over the
// Web Animations API (ADR-0049). Internal: not re-exported from `overlays/index.ts`.
//
//   - An overlay fades in from a transform that stands for where it comes from, and fades out to the same
//     one. The exit is shorter than the enter.
//   - Under `prefers-reduced-motion: reduce` the transform goes and the fade stays, as long as before.
//   - An exit is a picture of something that has already closed. The caller makes the overlay `inert` and
//     takes it out of its own state first, so nothing waits for the animation.
//   - Nothing plays without `Element.animate` (jsdom) or in a hidden tab, where no frame ends an animation.
import { prefersReducedMotion } from '../environment.js';
import {
  MOTION_DURATION_BASE,
  MOTION_DURATION_FAST,
  MOTION_EASE_STANDARD,
} from '../motion-tokens.js';

const EASING = `cubic-bezier(${MOTION_EASE_STANDARD.join(', ')})`;
const ENTER: KeyframeAnimationOptions = { duration: MOTION_DURATION_BASE * 1000, easing: EASING };
/** It holds its last frame, so that the overlay cannot show again before the caller takes it away. */
const EXIT: KeyframeAnimationOptions = {
  duration: MOTION_DURATION_FAST * 1000,
  easing: EASING,
  fill: 'forwards',
};

function play(
  element: Element,
  keyframes: PropertyIndexedKeyframes,
  timing: KeyframeAnimationOptions
): Animation {
  const animation = element.animate(keyframes, timing);
  // A cancelled animation rejects `finished`. A browser reports that to nobody, but happy-dom does, and
  // an application's test run fails on it.
  animation.finished.catch(() => undefined);
  return animation;
}

/** Whether an animation started on `element` now would be seen, and end. */
export function canAnimate(element: Element): boolean {
  return typeof element.animate === 'function' && document.visibilityState !== 'hidden';
}

/** Brings `element` in from `origin`, a transform of where it rests. Needs {@link canAnimate}. */
export function playEnter(element: Element, origin: string): Animation {
  return play(
    element,
    prefersReducedMotion() ? { opacity: [0, 1] } : { opacity: [0, 1], transform: [origin, 'none'] },
    ENTER
  );
}

/** Takes `element` out to `origin`, from where it is now: an enter in flight does not jump. Needs
 * {@link canAnimate}. */
export function playExit(element: Element, origin: string): Animation {
  return play(
    element,
    prefersReducedMotion() ? { opacity: 0 } : { opacity: 0, transform: origin },
    EXIT
  );
}

/** Fades the backdrop of `dialog` with its enter or exit. `undefined` in an engine that cannot animate a
 * `::backdrop` from script, which throws; the backdrop is then there, or gone, at once. */
export function fadeBackdrop(dialog: Element, direction: 'in' | 'out'): Animation | undefined {
  const [keyframes, timing] =
    direction === 'in' ? [{ opacity: [0, 1] }, ENTER] : [{ opacity: 0 }, EXIT];
  try {
    return play(dialog, keyframes, { ...timing, pseudoElement: '::backdrop' });
  } catch {
    return undefined;
  }
}

/** Slides `element` to its place from `distance` px below it (above it, when negative). It jumps there
 * under reduced motion. Needs {@link canAnimate}. */
export function playReflow(element: Element, distance: number): void {
  if (prefersReducedMotion()) return;
  play(element, { transform: [`translateY(${distance}px)`, 'none'] }, ENTER);
}
