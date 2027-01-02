// Dragging an item of a list with a pointer: what the gesture is at each event, and where the items are
// while one of them is out of its place. Pure, and it knows no node, so that a plain list and a virtual list
// can share it. Internal: no entry point exports it. The DOM part is `reorder-pointer.ts`.
//
// The gesture:
//
//   idle ──press on a handle──▶ pressed ──moves far enough──▶ dragging ──let go──▶ idle (the drop)
//                                  │                             │
//                                  └──second pointer, Escape─────┴──▶ spent ──let go──▶ idle
//
//   - A press that does not move far enough stays a press, and its click opens the menu.
//   - `spent` is a press that came to nothing while the pointer is still down. Its click must not open the menu,
//     so somebody has to wait for the release.
//   - From every phase a cancel, or a press of the same pointer whose release was missed, leads to `idle`.
//
// The places: all lengths are px down from the same origin, which the caller keeps still while the page
// scrolls. An item that goes down takes the lower edge of the last row it passes, one that goes up the upper
// edge of the first, and the rows between move by the space it left. So rows can differ in height.
//
// Reasoning: packages/view/DESIGN.md, `reorder-drag.ts`.

export type Gesture =
  | { readonly phase: 'idle' }
  | {
      readonly id: string;
      readonly phase: 'pressed';
      readonly pointerId: number;
      readonly slop: number;
      readonly x: number;
      readonly y: number;
    }
  | { readonly id: string; readonly phase: 'dragging'; readonly pointerId: number }
  | { readonly phase: 'spent'; readonly pointerId: number };

export const IDLE: Gesture = { phase: 'idle' };

/** How far a pointer moves before its press is a drag, in px. A finger rolls as it taps. */
const MOUSE_SLOP = 4;
const TOUCH_SLOP = 8;

/** The pointer `pointerId` is pressed on the handle of `id`. Call it when the gesture is idle. */
export const pressed = (
  id: string,
  { clientX: x, clientY: y, pointerId, pointerType }: PointerPress
): Gesture => ({
  id,
  phase: 'pressed',
  pointerId,
  slop: pointerType === 'mouse' ? MOUSE_SLOP : TOUCH_SLOP,
  x,
  y,
});

/** What {@link pressed} reads of a `PointerEvent`. */
export type PointerPress = Pick<PointerEvent, 'clientX' | 'clientY' | 'pointerId' | 'pointerType'>;

/** The pointer `pointerId` is at `x`, `y`. The same object when that changes nothing, as in a drag. */
export function moved(gesture: Gesture, pointerId: number, x: number, y: number): Gesture {
  if (gesture.phase !== 'pressed' || gesture.pointerId !== pointerId) return gesture;
  if (Math.hypot(x - gesture.x, y - gesture.y) < gesture.slop) return gesture;
  return { id: gesture.id, phase: 'dragging', pointerId };
}

/** The pointer `pointerId` was let go, or the browser took it away. */
export const ended = (gesture: Gesture, pointerId: number): Gesture =>
  gesture.phase !== 'idle' && gesture.pointerId === pointerId ? IDLE : gesture;

/** The user gave the gesture up with the pointer still down. */
export const givenUp = (gesture: Gesture): Gesture =>
  gesture.phase === 'pressed' || gesture.phase === 'dragging'
    ? { phase: 'spent', pointerId: gesture.pointerId }
    : gesture;

/** A press anywhere during the gesture. One of another pointer gives it up. One of the same pointer, or one
 * after it was given up, shows that its release was missed. */
export const pressedAgain = (gesture: Gesture, pointerId: number): Gesture =>
  gesture.phase === 'spent' || (gesture.phase !== 'idle' && gesture.pointerId === pointerId)
    ? IDLE
    : givenUp(gesture);

/** A row of the list where it is while nothing is dragged. */
export interface RowPlace {
  readonly bottom: number;
  /** `undefined` for a row that is no item: it makes room like the others, and nothing is dropped on it. */
  readonly id: string | undefined;
  readonly top: number;
}

/** `offset`, held inside the items of the list: an item dragged further would make the list scroll on. */
export function keepInside(rows: readonly RowPlace[], from: number, offset: number): number {
  const isItem = ({ id }: RowPlace): boolean => id !== undefined;
  const { bottom, top } = rows[from]!;
  return Math.min(
    Math.max(offset, rows.find(isItem)!.top - top),
    rows.findLast(isItem)!.bottom - bottom
  );
}

/** The row whose place the item at `from` takes when it is `offset` away from its own. It passes a row when
 * its edge in front crosses the middle of that row. */
export function targetOf(rows: readonly RowPlace[], from: number, offset: number): number {
  const step = Math.sign(offset);
  const { bottom, top } = rows[from]!;
  const edge = (step > 0 ? bottom : top) + offset;
  let target = from;
  if (step === 0) return target;
  for (let index = from + step; index >= 0 && index < rows.length; index += step) {
    const row = rows[index]!;
    if ((edge - (row.top + row.bottom) / 2) * step <= 0) break;
    if (row.id !== undefined) target = index;
  }
  return target;
}

/** How far the item at `from` is from its own place when it is in that of the row `to`. */
export function landingOffset(rows: readonly RowPlace[], from: number, to: number): number {
  return to > from ? rows[to]!.bottom - rows[from]!.bottom : rows[to]!.top - rows[from]!.top;
}

/** How far the row `index` moves to make room while the item at `from` is in the place of the row `to`. In a
 * list that is `dense` the rows are edge to edge, and those next to the item may be missing in `rows`. */
export function shiftOf(
  rows: readonly RowPlace[],
  from: number,
  to: number,
  index: number,
  dense = false
): number {
  if (dense) {
    const { bottom, top } = rows[from]!;
    const isPassed = index > from ? index <= to : index >= to;
    return index === from || !isPassed ? 0 : (bottom - top) * (index > from ? -1 : 1);
  }
  if (index > from && index <= to) return rows[from]!.top - rows[from + 1]!.top;
  if (index < from && index >= to) return rows[from]!.bottom - rows[from - 1]!.bottom;
  return 0;
}

/** How near to an edge the pointer scrolls, in px, and how fast at the edge, in px per ms. */
const SCROLL_ZONE = 64;
const SCROLL_SPEED = 1.2;

/** How fast to scroll what shows from `top` to `bottom` with the pointer at `y`, in px per ms: negative for up,
 * faster the nearer to the edge. */
export function scrollSpeed(y: number, top: number, bottom: number): number {
  const zone = Math.min(SCROLL_ZONE, (bottom - top) / 4);
  if (zone <= 0) return 0;
  const over = Math.max(top + zone - y, y - (bottom - zone));
  if (over <= 0) return 0;
  const depth = Math.min(over / zone, 1);
  return depth * depth * SCROLL_SPEED * (y < (top + bottom) / 2 ? -1 : 1);
}
