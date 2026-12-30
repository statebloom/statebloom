// How far the rows of a virtual list are scrolled.
//
// No browser lays out an element of any height, so the spacer that gives the list its scroll range ends
// at `SPACER_LIMIT`. Up to there the scroll position is the container's `scrollTop`. Rows that are higher
// together get a position of their own, in pixels from the top of the first row, and `shift` is what it is
// ahead of `scrollTop`. Rows are drawn `shift` higher than they lie, so they show where the browser
// scrolled to.
//
//   - A step (the wheel, a finger, a page) moves the position by the pixels the browser scrolled. `shift`
//     stays, so what the browser shows between two frames is right.
//   - A jump (a drag of the scrollbar) maps the whole range onto the rows. The first and the last
//     `EXACT_ENDS` pixels map one to one, so the wheel gets to both ends.
//   - After steps `scrollTop` is no longer where the position maps to, and the scrollbar would run out
//     before the rows do. It is corrected once the scroll has been quiet for a while, with `shift`, so no
//     row moves. Never during a scroll: a write would end the momentum of a finger, and undo a turn of the
//     wheel in WebKit.
//
// Rows that grow (growing-rows.ts) are measured while they scroll, so what is in view turns out to lie at
// another offset than it was taken to. Such a list keeps its own position at any height (`track`), and
// `resize` takes the new offset together with the new height: `shift` takes up the difference, no row in
// view moves, and `scrollTop` follows once the scroll is quiet.
//
// The position counts from the first row. A sticky header lies over the rows and has no part in it. One that
// scrolls away (`VirtualListState.headerSticks`) lies above the first row, where the position is below 0.
//
// Nothing here knows the height of a row, and every other module asks here for the position.
import { clamp } from './virtual-list-layout.js';

/**
 * The most the spacer is high, in CSS pixels. Measured on 2026-12-27 with the builds of Playwright 1.65.2
 * (Chromium 159.0, Firefox 159.0, WebKit 27.2) and a sticky header, as the greatest height that works:
 *
 * |                              | last row reachable | header sticks |
 * | ---------------------------- | ------------------ | ------------- |
 * | Chromium, 1 device pixel     | 33,554,401         | the same      |
 * | Chromium, 2 device pixels    | 16,777,185         | the same      |
 * | Chromium, 3 device pixels    | 11,184,780         | the same      |
 * | Firefox, any device pixels   | 17,895,665         | 8,948,417     |
 * | WebKit, 1 to 3 device pixels | 33,554,401         | the same      |
 *
 * Only Chromium's limit is in device pixels: 2^25 of them, so page zoom lowers it. The limits of Firefox
 * and WebKit are in CSS pixels. Firefox loses the sticky header from a scroll position of 8,947,848 px
 * (2^29 / 60), and gives a box that is too high no height at all. CSS `zoom: 2` halves every limit.
 *
 * 4,000,000 is under all of them up to 8 device pixels to a CSS pixel, which is 400% zoom (WCAG 1.4.10) on
 * a screen with 2.
 */
export const SPACER_LIMIT = 4_000_000;

/** How much of each end of the range maps one to one. */
const EXACT_ENDS = 1_000_000;

/**
 * How long a scroll has to be quiet before `scrollTop` is corrected. `scrollend` would tell, but is not
 * yet in every browser the package supports, and comes after each turn of a wheel.
 *
 * WebKit scrolls in a thread of its own, and a write undoes what that thread scrolled since the last frame.
 * Measured on 2026-12-29 (WebKit 27.2, no load): with a write 120 ms after each turn of the wheel, 27 of 120
 * turns that came 80 to 158 ms after another moved nothing. So the wait is longer than the pauses between two
 * turns. The scrollbar of a list that passes the limit is off by a fraction of a pixel meanwhile.
 */
const QUIET_MS = 1000;

/** The same near an end, where `scrollTop` could run out before the rows do. */
const QUIET_NEAR_END_MS = 120;

export interface ScrollPosition {
  /** Stop the timer and the listeners. */
  dispose(): void;
  /** The position now, from the first row: that of the last look, moved by what the browser has scrolled since. */
  now(): number;
  /** The position last seen, without a look at the container. */
  readonly offset: number;
  /**
   * All rows are `extent` pixels high now. The position stays, as far as there are rows. With `moved`, what
   * is in view lies at that offset now: the position follows it, and `scrollTop` is not written.
   */
  resize(extent: number, moved?: number): void;
  /** Put `scrollTop` back, which the browser drops when it moves the container in the document. */
  restore(): void;
  /** What the drawn place of a row leaves out of its offset. 0 up to the limit. */
  readonly shift: number;
  /** Scroll to `offset`. */
  to(offset: number): void;
  /** Whether to keep a position apart from `scrollTop` up to the limit too, for rows that are measured
   * while they scroll. */
  track(measured: boolean): void;
}

const positions = new WeakMap<HTMLElement, ScrollPosition>();

/** The position of the list on `container`, for `GridView`: its element knows of a move, the list does not. */
export const scrollPositionOf = (container: HTMLElement): ScrollPosition | undefined =>
  positions.get(container);

/**
 * The position of the rows in `container`, whose range `spacer` gives below a header of `headerHeight`.
 * `headerScrolls` tells whether the header scrolls away with the rows. `shifted` runs whenever `shift` changed,
 * to draw the rows again.
 */
export function createScrollPosition(
  container: HTMLElement,
  spacer: HTMLElement,
  headerHeight: () => number,
  headerScrolls: () => boolean,
  shifted: () => void
): ScrollPosition {
  /** How far the first row is below where the range starts. */
  const lead = (): number => (headerScrolls() ? headerHeight() : 0);
  let extent = 0;
  /** How much higher the rows are than the spacer. While it is 0, `scrollTop` is the position. */
  let excess = 0;
  /** Whether rows are measured while they scroll, see `track`. */
  let measured = false;
  /** How high the spacer is. */
  let spaced = 0;
  /** The position, but from where the range starts. */
  let offset = 0;
  let shift = 0;
  let top = 0;
  /** Whether the wheel or a finger has scrolled since the last quiet moment. */
  let gesture = false;
  /** What the fingers on the rows went down on. */
  const touched = new Set<EventTarget>();
  let watching = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Whether the position is kept apart from `scrollTop`. */
  const isOwn = (): boolean => excess > 0 || measured;
  const setSpacer = (height: number): void => {
    spaced = height;
    spacer.style.height = `${height}px`;
  };
  /** How much higher the spacer is than it has to be. */
  const slack = (): number => spaced - Math.min(extent, SPACER_LIMIT);

  /** The `scrollTop` that `position` maps to. */
  const topAt = (position: number): number => {
    if (excess === 0 || position <= EXACT_ENDS) return position;
    if (position >= extent - EXACT_ENDS) return position - excess;
    const share = (position - EXACT_ENDS) / (extent - 2 * EXACT_ENDS);
    return EXACT_ENDS + share * (SPACER_LIMIT - 2 * EXACT_ENDS);
  };
  /** The other way round, as the shift at `scrollTop`: whole pixels, so rows are drawn sharp. */
  const shiftAt = (scrollTop: number): number =>
    Math.round(
      (excess * clamp(scrollTop - EXACT_ENDS, 0, SPACER_LIMIT - 2 * EXACT_ENDS)) /
        (SPACER_LIMIT - 2 * EXACT_ENDS)
    );
  const lastOffset = (): number => Math.max(0, extent + headerHeight() - container.clientHeight);
  /** Whether the browser can scroll no further than `room` one way. */
  const nearEnd = (room: number): boolean =>
    top <= room || top >= container.scrollHeight - container.clientHeight - 1 - room;

  const setShift = (next: number): void => {
    if (next === shift) return;
    shift = next;
    shifted();
  };

  /** Scroll the container to where `offset` maps to. */
  const align = (): void => {
    // Not a plain write, which `scroll-behavior: smooth` would turn into a scroll of its own.
    container.scrollTo({ behavior: 'instant', top: offset - Math.round(offset - topAt(offset)) });
    top = container.scrollTop;
    setShift(offset - top);
  };

  /** The most pixels one scroll event may bring and still be a step. */
  const stepLimit = (): number => {
    const height = container.clientHeight;
    const pages = 4 * height;
    // Half of what a pixel of the scrollbar's thumb stands for: a screen may have two to a CSS pixel.
    const thumb = SPACER_LIMIT / height / 2;
    // In a high grid a pixel of the thumb is less than a few pages, in a low one a fast flick is more.
    return gesture ? Math.max(pages, thumb) : Math.min(pages, thumb);
  };

  const quiet = (): void => {
    timer = undefined;
    if (touched.size > 0) return; // a finger that rests may go on
    gesture = false;
    // An event is still to come for a scroll that is not followed yet, and starts the timer again.
    if (!isOwn() || container.scrollTop !== top) return;
    const loose = slack() > 0;
    if (loose) setSpacer(Math.min(extent, SPACER_LIMIT));
    if (!loose && Math.abs(topAt(offset) - top) < 1) return;
    align();
    // The rows moved with `scrollTop` and are back in place only once they are laid out. Until then Firefox
    // looks for what is under the mouse among the moved rows, and a click that begins or ends there is lost.
    container.getBoundingClientRect();
  };
  const waitForQuiet = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (nearEnd(4 * container.clientHeight)) quiet();
      else timer = setTimeout(quiet, QUIET_MS - QUIET_NEAR_END_MS);
    }, QUIET_NEAR_END_MS);
  };

  const onWheel = (): void => {
    gesture = true;
    // Measured rows can leave more to scroll than `scrollTop` has. Nothing moves then, and the correction
    // must not wait until the user gives up.
    if (timer === undefined || !measured || container.scrollTop !== top || !nearEnd(0)) {
      waitForQuiet();
    }
  };
  const onTouchStart = ({ target }: TouchEvent): void => {
    gesture = true;
    touched.add(target!);
    // On the target, which gets the end of the touch also when its cell has rendered it away.
    target!.addEventListener('touchend', onTouchEnd as EventListener, { passive: true });
    target!.addEventListener('touchcancel', onTouchEnd as EventListener, { passive: true });
  };
  const onTouchEnd = ({ currentTarget, targetTouches }: TouchEvent): void => {
    if (targetTouches.length > 0) return; // another finger on it
    currentTarget!.removeEventListener('touchend', onTouchEnd as EventListener);
    currentTarget!.removeEventListener('touchcancel', onTouchEnd as EventListener);
    touched.delete(currentTarget!);
    waitForQuiet();
  };
  /** Only a list with a position of its own listens. */
  const watch = (): void => {
    if (watching) return;
    watching = true;
    container.addEventListener('wheel', onWheel, { passive: true });
    container.addEventListener('touchstart', onTouchStart, { passive: true });
    // The list keeps the position itself.
    container.style.overflowAnchor = 'none';
  };

  const now = (): number => {
    const scrollTop = container.scrollTop;
    if (!isOwn()) return (offset = top = scrollTop);
    const distance = scrollTop - top;
    if (distance !== 0 || timer === undefined) waitForQuiet();
    if (distance === 0) return offset;
    top = scrollTop;
    // The scrollbar or a script that reaches an end means the first or the last row.
    const jumps = Math.abs(distance) > stepLimit() || (measured && !gesture && nearEnd(0));
    if (jumps) setShift(shiftAt(top));
    // Past an end only by as much as the browser itself lets the content be pulled.
    offset = clamp(top + shift, Math.min(0, top), Math.max(lastOffset(), top + excess - slack()));
    if (offset !== top + shift) setShift(offset - top);
    return offset;
  };

  const position: ScrollPosition = {
    get offset() {
      return offset - lead();
    },
    get shift() {
      return shift;
    },
    now: () => now() - lead(),
    restore() {
      container.scrollTo({ behavior: 'instant', top });
    },
    to(next) {
      const wanted = next + lead();
      if (!isOwn()) {
        container.scrollTop = wanted;
        return;
      }
      offset = clamp(Math.round(wanted), 0, lastOffset());
      align();
    },
    resize(next, moved) {
      const nextExcess = Math.max(0, next - SPACER_LIMIT);
      const own = isOwn() || nextExcess > 0;
      if (own) {
        if (next === extent && moved === undefined) return;
        now(); // what the browser has scrolled so far, in the old measure
      }
      extent = next;
      excess = nextExcess;
      const height = Math.min(next, SPACER_LIMIT);
      // A spacer that shrinks under a scroll could end it. It is fitted when the scroll is quiet.
      setSpacer(measured && timer !== undefined ? Math.max(spaced, height) : height);
      if (!own) return;
      if (moved !== undefined) {
        offset = clamp(moved + lead(), Math.min(0, container.scrollTop), lastOffset());
      } else if (offset > lastOffset()) {
        offset = lastOffset();
        // Other rows are in view, and the browser reports no scroll when `scrollTop` stays the same.
        queueMicrotask(() => container.dispatchEvent(new Event('scroll')));
      }
      if (!isOwn()) {
        container.scrollTo({ behavior: 'instant', top: offset });
        offset = top = container.scrollTop;
        setShift(0);
        return;
      }
      watch();
      // Not aligned here: rows may arrive during a scroll.
      top = container.scrollTop;
      setShift(offset - top);
      if (timer === undefined) waitForQuiet();
    },
    track(next) {
      now();
      measured = next;
      if (isOwn()) watch();
      else setShift(0);
    },
    dispose() {
      clearTimeout(timer);
      excess = 0;
      measured = false;
      positions.delete(container);
      container.removeEventListener('wheel', onWheel);
      container.removeEventListener('touchstart', onTouchStart);
    },
  };
  positions.set(container, position);
  return position;
}
