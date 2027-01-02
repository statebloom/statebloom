// The pointer of `<sb-reorder-list>` and of the handles in a grid: the events of a drag, the pointer's capture, and what moves on the
// page. What the events mean and where the items go is in `reorder-drag.ts`. Internal.
//
// Rules:
//   - Nothing of a drag outlives it. Every listener of a gesture is on one `AbortController`, which ends with
//     the gesture, and while the list is idle there is no listener, capture, frame or timer here. A release, a
//     cancel, a lost capture, a page that is hidden or loses the focus, a move with no button down and
//     the next press each end the gesture.
//   - The pointer is captured by the element, which the application does not move while it shows a new order.
//     That happens when the drag starts and not at the press: a captured pointer clicks on the element, and
//     the click of a tap has to reach the handle.
//   - Nodes are only translated, over the Web Animations API. So no `style` of the author is touched, a
//     transition of theirs does not delay the pointer, and `cancel()` leaves nothing behind. The dragged item
//     also gets classes, which go again.
//   - A move of the pointer stores a number. One frame loop, which runs during the drag alone, reads the
//     place of the list once per frame, scrolls near an edge, and writes.
//   - Places count from the top of the list, so nothing has to be measured again when anything scrolls.
//   - After a drop the items stay where the user sees them until the application shows the order. Then the
//     translations go, and what is not at its place yet slides there from where it was.
//   - A move that could not be stored is marked here too: the rows slide back from the places the move gave
//     them, and the item gets one brief tint. Both are animations, so nothing of the author's is written.
//   - Under `prefers-reduced-motion: reduce` the item follows the pointer, and everything else jumps (ADR-0049).
//
// Reasoning: packages/view/DESIGN.md, `reorder-pointer.ts`.
import { AddedAttributes } from './element-additions.js';
import { prefersReducedMotion } from './environment.js';
import {
  MOTION_DURATION_BASE,
  MOTION_DURATION_SETTLE,
  MOTION_DURATION_SLOW,
  MOTION_EASE_SETTLE,
  MOTION_EASE_STANDARD,
} from './motion-tokens.js';
import {
  ended,
  givenUp,
  IDLE,
  keepInside,
  landingOffset,
  moved,
  pressed,
  pressedAgain,
  scrollSpeed,
  shiftOf,
  targetOf,
  type Gesture,
  type RowPlace,
} from './reorder-drag.js';
import type { Move } from './reorder.js';

export interface ReorderPointerHost {
  /** Take in what the application did to its nodes, which calls {@link ReorderPointer.refresh}. */
  readonly catchUp: () => void;
  /** `id` goes before or after the item `beside`. `false` when that was refused. */
  readonly dropped: (id: string, beside: string, isAfter: boolean) => boolean;
  /** Every row is at its own place again, and nothing of the drag is left. */
  readonly settled?: () => void;
  /** Where the rows are, `null` while there is no list. */
  readonly surface: () => ReorderSurface | null;
  /** A drag starts or ends. */
  readonly toggled: (isDragging: boolean) => void;
}

/** Where the rows of a list are on the page: read from their nodes ({@link listSurface}), or known without them. */
export interface ReorderSurface {
  /** How much of the top of `scroller` something lies over, in px. */
  readonly coveredBy?: (scroller: Element) => number;
  /** What the rows are in. */
  readonly element: Element;
  /** Whether the places are computed. Then the rows are edge to edge, some of them may have no node, and the
   * nodes may be anywhere while the places are read. */
  readonly isComputed: boolean;
  /** Where the places count from, in px from the top of the viewport. */
  readonly origin: () => number;
  /** The rows that are on the page, from the top down. With `target` also the row of that id, where its place is
   * known without it. */
  readonly rows: (target?: string) => readonly PlacedRow[];
}

/** A row and its place without the translations of a drag. */
export interface PlacedRow extends RowPlace {
  /** `undefined` for a row that is not on the page. */
  readonly node: HTMLElement | undefined;
}

/** The surface of a `list` whose children are the rows. `idOf` has the id of a row, `undefined` for one that is
 * no item. */
export function listSurface(
  list: Element,
  idOf: (row: Element) => string | undefined
): ReorderSurface {
  const origin = (): number => list.getBoundingClientRect().top - list.scrollTop;
  return {
    element: list,
    isComputed: false,
    origin,
    rows() {
      const start = origin();
      const rows: PlacedRow[] = [];
      for (const node of list.children) {
        const { bottom, height, top } = node.getBoundingClientRect();
        if (height === 0) continue;
        rows.push({
          bottom: bottom - start,
          id: idOf(node),
          node: node as HTMLElement,
          top: top - start,
        });
      }
      return rows;
    },
  };
}

/** A row on the page. It is translated from `start` to `end`, as far as `animation` is, else to `end`. */
interface Row extends PlacedRow {
  animation: Animation | undefined;
  end: number;
  /** Whether it is on the page only now: it does not slide, since nobody saw it elsewhere. */
  isNew: boolean;
  start: number;
}

interface Lift {
  from: number;
  /** Where the pointer holds the item, in px from its top. */
  readonly grabbedAt: number;
  readonly id: string;
  readonly isReduced: boolean;
  /** The classes on the item. `undefined` for a move that goes back by itself, which writes none. */
  look: AddedAttributes | undefined;
  /** `dropped` is out of the user's hand and not shown by the application yet, `landing` on its way to rest. */
  phase: 'dragging' | 'dropped' | 'landing';
  rows: readonly Row[];
  /** What can scroll around the list, the innermost first. */
  readonly scrollers: readonly Element[];
  /** Where the pointer was when the drag started. */
  readonly startY: number;
  surface: ReorderSurface;
  to: number;
  y: number;
}

// The background keeps the text below from showing through. A dark theme hides the shadow and forced colors drop it,
// so there is a line around the item too.
const heldClass =
  'sb:relative sb:z-raised sb:rounded-control sb:bg-surface sb:transition-shadow sb:duration-fast sb:ease-standard sb:motion-reduce:transition-none';
const liftedClass = `${heldClass} sb:shadow-overlay sb:outline-solid sb:outline-1 sb:outline-border`;

const SLIDE: KeyframeAnimationOptions = {
  duration: MOTION_DURATION_BASE * 1000,
  easing: `cubic-bezier(${MOTION_EASE_STANDARD.join(', ')})`,
  fill: 'forwards',
};
const SETTLE: KeyframeAnimationOptions = {
  duration: MOTION_DURATION_SETTLE * 1000,
  easing: MOTION_EASE_SETTLE,
  fill: 'forwards',
};
// The tint of an item whose move failed: it holds for half its time and fades. Only colors change, so it
// stays under reduced motion. Forced colors drop the background and keep the line. It is over the rows it
// passes on its way back, where the item is positioned.
const line = { outlineOffset: '-2px', outlineStyle: 'solid', outlineWidth: '2px' };
const tinted = {
  ...line,
  backgroundColor: 'var(--sb-danger-soft, rgb(220 38 38 / 0.16))',
  outlineColor: 'var(--sb-danger-strong, #b91c1c)',
  zIndex: 1,
};
const TINT: Keyframe[] = [
  { ...tinted, offset: 0 },
  { ...tinted, offset: 0.5 },
  { ...line, offset: 1, outlineColor: 'transparent', zIndex: 1 },
];

/** For a translation that stays as it is. */
const HOLD: KeyframeAnimationOptions = { duration: 1, fill: 'forwards' };

/** How long after a release its click can come, in ms. That of a finger is a message of its own. */
const CLICK_MS = 100;
/** The longest time one frame scrolls for, in ms, so that a slow frame does not make the list jump. */
const LONGEST_FRAME_MS = 50;

const translation = (from: number, to: number): PropertyIndexedKeyframes => ({
  translate: [`0 ${from}px`, `0 ${to}px`],
});

const atRest = (place: PlacedRow): Row => ({
  ...place,
  animation: undefined,
  end: 0,
  isNew: false,
  start: 0,
});

/** How far `row` is from its place on the page now, also in the middle of a slide. */
function offsetOf({ animation, end, start }: Row): number {
  return start + (end - start) * (animation?.effect?.getComputedTiming().progress ?? 1);
}

function slide(row: Row, end: number, timing: KeyframeAnimationOptions | undefined): void {
  const start = offsetOf(row);
  const isMoving = timing !== undefined && Math.abs(end - start) >= 0.5;
  row.animation?.cancel();
  row.animation = undefined;
  row.start = start;
  row.end = end;
  if (isMoving) row.animation = row.node?.animate(translation(start, end), timing);
  else if (end !== 0) row.animation = row.node?.animate(translation(end, end), HOLD);
}

/** Put `row` at `offset`, for as long as the pointer has it. A paused animation keeps its layer. */
function hold(row: Row, offset: number): void {
  const { animation } = row;
  if (animation !== undefined && row.end === offset) return;
  row.start = offset;
  row.end = offset;
  const keyframes = translation(offset, offset);
  if (animation !== undefined) (animation.effect as KeyframeEffect).setKeyframes(keyframes);
  else {
    row.animation = row.node?.animate(keyframes, HOLD);
    row.animation?.pause();
  }
}

/** What scrolls `list` up and down. The page does not when the list is in something fixed, as a dialog is, or
 * while the page is kept from scrolling. */
function scrollersOf(list: Element): readonly Element[] {
  const scrollers: Element[] = [];
  const { body, documentElement, scrollingElement } = list.ownerDocument;
  const root = getComputedStyle(documentElement).overflowY;
  // The page takes the overflow of the body when the root has none.
  const isBodyPage = root === 'visible';
  const end = isBodyPage ? body : documentElement;
  let node: Element | null = list;
  while (node !== null && node !== end) {
    const { overflowY, position } = getComputedStyle(node);
    if (/auto|scroll/.test(overflowY) && node.scrollHeight > node.clientHeight) {
      scrollers.push(node);
    }
    if (position === 'fixed') return scrollers;
    const parent: Node | null = node.assignedSlot ?? node.parentNode;
    const isShadow: boolean = parent?.nodeType === Node.DOCUMENT_FRAGMENT_NODE;
    node = isShadow ? (parent as ShadowRoot).host : (parent as Element | null);
  }
  const page = isBodyPage ? getComputedStyle(body).overflowY : root;
  if (scrollingElement !== null && page !== 'hidden') scrollers.push(scrollingElement);
  return scrollers;
}

export class ReorderPointer {
  readonly #element: HTMLElement;
  readonly #host: ReorderPointerHost;
  #frame = 0;
  #gesture: Gesture = IDLE;
  #lastFrame = 0;
  #lift: Lift | undefined;
  /** Ends the listeners of the gesture. */
  #listening: AbortController | undefined;

  public constructor(element: HTMLElement, host: ReorderPointerHost) {
    this.#element = element;
    this.#host = host;
  }

  /** Whether an item is in the user's hand. */
  public get isDragging(): boolean {
    return this.#gesture.phase === 'dragging';
  }

  /** A press on the handle of `id`. */
  public press(event: PointerEvent, id: string): void {
    // A second pointer has given the gesture up (`#heard`), and is none of its own.
    if (this.#gesture.phase !== 'idle') return;
    this.#gesture = pressed(id, event);
    this.#listening = new AbortController();
    const options = { capture: true, signal: this.#listening.signal };
    for (const type of [
      'pointermove',
      'pointerup',
      'pointercancel',
      'lostpointercapture',
      'pointerdown',
      'keydown',
      'blur',
      'visibilitychange',
      'selectstart',
      'dragstart',
      'contextmenu',
    ]) {
      window.addEventListener(type, this.#heard, options);
    }
  }

  /** The application changed its nodes. `held` has the items whose move it has not shown yet. */
  public refresh(held: ReadonlyMap<string, number>): void {
    const lift = this.#lift;
    if (lift === undefined) return;
    if (lift.phase === 'dropped' && !held.has(lift.id)) lift.phase = 'landing';
    this.#measureAgain(lift);
  }

  /** The drop was undone: the item goes back, if it is still shown where it was dropped. */
  public putBack(): void {
    if (this.#lift?.phase === 'dropped') this.#land(this.#lift);
  }

  /** `move` of `item` could not be stored, and the page does not show it. `wasShown`: the page did, so the
   * rows go back from there. A drag has its own way back ({@link putBack}). */
  public failed(item: HTMLElement, move: Move, wasShown: boolean): void {
    // Without the Web Animations API, as in jsdom, nothing plays.
    if (typeof item.animate !== 'function') return;
    if (wasShown) this.#goBack(move);
    this.tint(item);
  }

  /** Mark `item`, whose move could not be stored. */
  public tint(item: HTMLElement): void {
    item.animate?.(TINT, MOTION_DURATION_SLOW * 1000);
  }

  /** End everything at once, with each item at its own place. */
  public stop(): void {
    this.#enter(IDLE);
    this.#clear();
  }

  // ── The gesture ────────────────────────────────────────────────────────────

  readonly #heard = (event: Event): void => {
    const gesture = this.#gesture;
    const { clientX, clientY, pointerId } = event as PointerEvent;
    switch (event.type) {
      case 'pointermove':
        // The release happened where the page did not hear it.
        if ((event as PointerEvent).buttons === 0) this.#enter(ended(gesture, pointerId));
        else {
          if (this.#lift?.phase === 'dragging' && this.#isOurs(pointerId)) this.#lift.y = clientY;
          this.#enter(moved(gesture, pointerId, clientX, clientY), clientY);
        }
        return;
      case 'pointerup':
        if (!this.#isOurs(pointerId)) return;
        if (gesture.phase !== 'pressed') this.#swallowClick();
        if (gesture.phase === 'dragging') this.#lift!.y = clientY;
        this.#enter(IDLE, undefined, gesture.phase === 'dragging');
        return;
      case 'pointercancel':
        this.#enter(ended(gesture, pointerId));
        return;
      case 'lostpointercapture':
        // A finger's pointer goes from the handle to the element when the drag starts, and is let go by the
        // element when it is given up. Neither ends the gesture.
        if (gesture.phase !== 'spent' && !this.#element.hasPointerCapture(pointerId)) {
          this.#enter(ended(gesture, pointerId));
        }
        return;
      case 'pointerdown':
        this.#enter(pressedAgain(gesture, pointerId));
        return;
      case 'keydown':
        if ((event as KeyboardEvent).key !== 'Escape' || gesture.phase !== 'dragging') return;
        // It does not also close the dialog the list is in.
        event.preventDefault();
        event.stopImmediatePropagation();
        this.#enter(givenUp(gesture));
        return;
      case 'blur':
        if (event.target === window) this.#enter(IDLE);
        return;
      case 'visibilitychange':
        if (document.visibilityState === 'hidden') this.#enter(IDLE);
        return;
      default:
        // No selection, no drag of selected text and no menu of the browser out of a press on a handle.
        if (gesture.phase !== 'spent') event.preventDefault();
    }
  };

  #isOurs(pointerId: number): boolean {
    return this.#gesture.phase !== 'idle' && this.#gesture.pointerId === pointerId;
  }

  #enter(next: Gesture, y = 0, isDrop = false): void {
    const before = this.#gesture;
    if (next === before) return;
    if (next.phase === 'dragging') this.#element.setPointerCapture(next.pointerId);
    this.#gesture = next;
    if (next.phase === 'idle') this.#listening?.abort();
    if (next.phase === 'dragging') {
      // There is nothing to drag when the press itself took the item off the page.
      if (this.#liftUp(next.id, y)) this.#host.toggled(true);
      else this.#enter(givenUp(next));
      return;
    }
    if (before.phase !== 'dragging') return;
    cancelAnimationFrame(this.#frame);
    if (this.#element.hasPointerCapture(before.pointerId)) {
      this.#element.releasePointerCapture(before.pointerId);
    }
    this.#host.toggled(false);
    if (this.#lift?.phase !== 'dragging') return;
    if (isDrop) this.#drop(this.#lift);
    else this.#land(this.#lift);
  }

  /** The click of the release that comes now is not one on what is under the pointer. */
  #swallowClick(): void {
    const guard = new AbortController();
    const options = { capture: true, signal: guard.signal };
    const end = (): void => guard.abort();
    window.addEventListener('pointerdown', end, options);
    window.addEventListener(
      'click',
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        end();
      },
      options
    );
    setTimeout(end, CLICK_MS);
  }

  // ── The items ──────────────────────────────────────────────────────────────

  #liftUp(id: string, y: number): boolean {
    this.#clear();
    this.#host.catchUp();
    const surface = this.#host.surface();
    const rows = (surface?.rows() ?? []).map(atRest);
    const from = rows.findIndex((row) => row.id === id);
    if (surface === null || from < 0) return false;
    const { node, top } = rows[from]!;
    this.#lift = {
      from,
      grabbedAt: y - surface.origin() - top,
      id,
      isReduced: prefersReducedMotion(),
      look: new AddedAttributes(node!),
      phase: 'dragging',
      rows,
      scrollers: scrollersOf(surface.element),
      startY: y,
      surface,
      to: from,
      y,
    };
    this.#lift.look!.apply({ class: liftedClass });
    hold(rows[from]!, 0);
    this.#lastFrame = performance.now();
    this.#frame = requestAnimationFrame(this.#tick);
    return true;
  }

  readonly #tick = (now: number): void => {
    const lift = this.#lift!;
    this.#scroll(lift, Math.min(Math.max(now - this.#lastFrame, 0), LONGEST_FRAME_MS));
    this.#follow(lift);
    this.#lastFrame = now;
    this.#frame = requestAnimationFrame(this.#tick);
  };

  /** Scroll when the pointer is near an edge that hides a part of the list. */
  #scroll({ rows, scrollers, startY, surface, y }: Lift, elapsed: number): void {
    const origin = surface.origin();
    const { documentElement, scrollingElement } = surface.element.ownerDocument;
    const height = documentElement.clientHeight;
    for (const scroller of scrollers) {
      const isPage = scroller === scrollingElement;
      const box = isPage ? { bottom: height, top: 0 } : scroller.getBoundingClientRect();
      const top = Math.max(box.top + (surface.coveredBy?.(scroller) ?? 0), 0);
      const bottom = Math.min(box.bottom, height);
      const speed = scrollSpeed(y, top, bottom);
      // An item picked up near an edge stays until it is moved toward it.
      const isWanted =
        speed < 0
          ? y < startY && origin + rows[0]!.top < top
          : speed > 0 && y > startY && origin + rows.at(-1)!.bottom > bottom;
      if (!isWanted) continue;
      const before = scroller.scrollTop;
      // A whole px at least: some engines round the rest away.
      const distance = Math.sign(speed) * Math.ceil(Math.abs(speed) * elapsed);
      scroller.scrollBy({ behavior: 'instant', top: distance });
      if (scroller.scrollTop !== before) return;
    }
  }

  /** Put the item under the pointer, and the others out of its way. */
  #follow(lift: Lift): void {
    const { from, grabbedAt, rows, surface, y } = lift;
    const row = rows[from]!;
    const offset = keepInside(rows, from, y - surface.origin() - grabbedAt - row.top);
    hold(row, offset);
    const to = targetOf(rows, from, offset);
    if (to === lift.to) return;
    lift.to = to;
    this.#arrange(lift);
  }

  #drop(lift: Lift): void {
    this.#host.catchUp();
    // The item can have gone in that, and the drag with it.
    if (lift.phase !== 'dragging') return;
    this.#follow(lift);
    const { from, id, rows, to } = lift;
    if (to === from) {
      this.#land(lift);
      return;
    }
    lift.phase = 'dropped';
    if (!this.#host.dropped(id, rows[to]!.id!, to > from)) this.#land(lift);
    // An application that shows the order within the event may have taken it over.
    if (lift.phase !== 'dropped') return;
    lift.look!.apply({ class: heldClass });
    this.#arrange(lift);
  }

  /** The page shows the item at its old place again: slide the rows there from where `move` had them. */
  #goBack({ id, nextId, previousId }: Move): void {
    // Rows in the user's hand stay there, and an item on its way goes on from where it is (`#measureAgain`).
    const lift = this.#lift;
    if (lift !== undefined && (lift.phase !== 'landing' || lift.id === id)) return;
    this.#clear();
    const surface = this.#host.surface();
    if (surface === null) return;
    const rows = surface.rows().map(atRest);
    const from = rows.findIndex((row) => row.id === id);
    if (from < 0) return;
    const others = rows.toSpliced(from, 1);
    const after = others.findIndex((row) => row.id === previousId);
    const to = after < 0 ? others.findIndex((row) => row.id === nextId) : after + 1;
    if (to < 0 || to === from) return;
    for (const [index, row] of rows.entries()) {
      row.start = row.end =
        index === from
          ? landingOffset(rows, from, to)
          : shiftOf(rows, from, to, index, surface.isComputed);
    }
    this.#lift = {
      from,
      grabbedAt: 0,
      id,
      isReduced: prefersReducedMotion(),
      look: undefined,
      phase: 'landing',
      rows,
      scrollers: [],
      startY: 0,
      surface,
      to,
      y: 0,
    };
    this.#land(this.#lift);
  }

  /** Let every row go to its own place. */
  #land(lift: Lift): void {
    lift.phase = 'landing';
    lift.look?.apply({ class: heldClass });
    this.#arrange(lift);
    const { rows } = lift;
    void Promise.allSettled(rows.map(({ animation }) => animation?.finished)).then(() => {
      if (this.#lift === lift && lift.rows === rows) this.#clear();
    });
  }

  /** Bring every row to where it belongs in this phase. The one in the user's hand follows the pointer. */
  #arrange({ from, isReduced, phase, rows, surface, to }: Lift): void {
    for (const [index, row] of rows.entries()) {
      const { isNew } = row;
      row.isNew = false;
      const isLifted = index === from;
      if (isLifted && phase === 'dragging') continue;
      let end = 0;
      if (phase !== 'landing') {
        end = isLifted
          ? landingOffset(rows, from, to)
          : shiftOf(rows, from, to, index, surface.isComputed);
      }
      // There, or on its way, already.
      if (row.end === end && (row.animation ? row.animation.playState !== 'paused' : end === 0)) {
        continue;
      }
      slide(row, end, isReduced || isNew ? undefined : isLifted ? SETTLE : SLIDE);
    }
  }

  /** The nodes changed: find the rows again, by id, and let each go on from where it was seen last. A row that
   * is still at its place in its node is left alone. */
  #measureAgain(lift: Lift): void {
    const before = lift.rows;
    const wasDragging = lift.phase === 'dragging';
    const onPage = before.filter(({ node }) => node !== undefined);
    const seen = new Map(onPage.map((row) => [row.id ?? row.node, row.top + offsetOf(row)]));
    const kept = new Map<HTMLElement | undefined, Row>();
    for (const row of onPage) {
      if (lift.surface.isComputed) kept.set(row.node, row);
      else row.animation?.cancel();
    }
    const beside = before[lift.to]?.id;
    const surface = this.#host.surface();
    // The user may scroll away from where the item was dropped.
    const target = lift.phase === 'dropped' ? beside : undefined;
    const rows = (surface?.rows(target) ?? []).map((place): Row => {
      const old = kept.get(place.node);
      if (old?.id === place.id && old?.top === place.top && old?.bottom === place.bottom) {
        kept.delete(place.node);
        return old;
      }
      const row = atRest(place);
      const top = seen.get(row.id ?? row.node);
      if (top === undefined) row.isNew = true;
      else row.start = row.end = top - row.top;
      return row;
    });
    for (const { animation } of kept.values()) animation?.cancel();
    lift.rows = rows;
    lift.surface = surface ?? lift.surface;
    lift.from = rows.findIndex(({ id }) => id === lift.id);
    lift.to = rows.findIndex(({ id }) => id === beside);
    const item = rows[lift.from];
    if (item !== undefined && lift.look !== undefined && item.node !== lift.look.element) {
      lift.look.release();
      lift.look = new AddedAttributes(item.node!);
      lift.look.apply({ class: lift.phase === 'dragging' ? liftedClass : heldClass });
    }
    if (lift.phase === 'landing' || item === undefined || surface === null) {
      this.#land(lift);
      // Without its item there is nothing left to drag.
      if (wasDragging) this.#enter(givenUp(this.#gesture));
    } else if (lift.phase === 'dropped' && lift.to < 0) this.#land(lift);
    else {
      if (lift.phase === 'dragging') this.#follow(lift);
      this.#arrange(lift);
    }
  }

  #clear(): void {
    const lift = this.#lift;
    if (lift === undefined) return;
    this.#lift = undefined;
    for (const { animation } of lift.rows) animation?.cancel();
    lift.look?.release();
    this.#host.settled?.();
  }
}
