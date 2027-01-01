// The order of a list whose items the user moves: what a move is, and how a move that the application has
// not shown yet is held. Pure, and it knows only ids, so a plain list, a pointer and a virtual list can
// share it. Internal: no entry point exports it.
//
// The order belongs to the application. A move is reported, and the application answers by showing the
// items in a new order, maybe much later. Until then the move is held:
//   - `shown` is the order on the page, `projected` the same with the held moves in it. The next move counts
//     from `projected`, so three quick presses move an item three places however late the answers are.
//   - A held item is let go when it is in its place or gone. "In its place" is measured by the item before it
//     that both orders have, so items that come and go meanwhile change nothing.
//   - Every held move is let go, and the page is right, when the places they name have lost their meaning: the
//     application refused a move or put the item somewhere else, which the later moves were counted from, or
//     other items changed places among themselves.
//
// Reasoning: packages/view/DESIGN.md, `reorder.ts`.

export interface ReorderState {
  /** The items with a move that is not shown yet, each with how many of its moves are unanswered. The one
   * that moved last is last. */
  readonly held: ReadonlyMap<string, number>;
  /** The order with the held moves in it. The same array as `shown` while nothing is held. */
  readonly projected: readonly string[];
  /** The order the application shows. */
  readonly shown: readonly string[];
}

/** One move, as the application is told of it. */
export interface Move {
  /** The position the item leaves, from 0. */
  readonly from: number;
  readonly id: string;
  /** The item after the new place, or `null` at the end. */
  readonly nextId: string | null; // parse-once-exempt: an id from the page's own markup
  /** The item before the new place, or `null` at the start. */
  readonly previousId: string | null; // parse-once-exempt: an id from the page's own markup
  /** The position the item gets, from 0. */
  readonly to: number;
}

export type MoveDirection = 'bottom' | 'down' | 'top' | 'up';

const NOTHING_HELD: ReadonlyMap<string, number> = new Map();

/** The position `direction` leads to from `from`, in a list of `count`. It is `from` at the end. */
export function positionAfter(from: number, direction: MoveDirection, count: number): number {
  switch (direction) {
    case 'bottom':
      return count - 1;
    case 'down':
      return Math.min(from + 1, count - 1);
    case 'top':
      return 0;
    case 'up':
      return Math.max(from - 1, 0);
  }
}

/** Move `id` to the position `to` and hold it there. `undefined` when it is there already, or unknown. */
export function moveItem(
  state: ReorderState,
  id: string,
  to: number
): { readonly move: Move; readonly state: ReorderState } | undefined {
  const from = state.projected.indexOf(id);
  if (from < 0 || from === to) return undefined;
  const projected = state.projected.toSpliced(from, 1).toSpliced(to, 0, id);
  const held = new Map(state.held);
  held.delete(id);
  held.set(id, (state.held.get(id) ?? 0) + 1);
  return {
    move: {
      from,
      id,
      nextId: projected[to + 1] ?? null,
      previousId: projected[to - 1] ?? null,
      to,
    },
    state: settle(state.shown, state.shown, projected, held),
  };
}

/** The application shows `shown` now. */
export function showOrder(state: ReorderState, shown: readonly string[]): ReorderState {
  return settle(state.shown, shown, state.projected, state.held);
}

/** The order as it is shown, with no move held: where a list starts, and after a refusal. */
export const showing = (shown: readonly string[]): ReorderState => ({
  held: NOTHING_HELD,
  projected: shown,
  shown,
});

/** An earlier move of `id` failed while a later one is held. The later one says where the item goes, so it
 * stays, and one answer fewer is to come. */
export function dropEarlierMove(state: ReorderState, id: string): ReorderState {
  const moves = state.held.get(id) ?? 0;
  return moves > 1 ? { ...state, held: new Map(state.held).set(id, moves - 1) } : state;
}

/** The nearest item of `among` before `id`, or `null` when `id` comes first. */
function before(order: readonly string[], id: string, among: ReadonlySet<string>): string | null {
  for (let index = order.indexOf(id) - 1; index >= 0; index -= 1) {
    if (among.has(order[index]!)) return order[index]!;
  }
  return null;
}

/** Whether the items of `among` that both orders have are in the same order in them. */
function hasSameOrder(
  one: readonly string[],
  other: readonly string[],
  among: ReadonlySet<string>
): boolean {
  if (one === other) return true;
  const inOne = new Set(one.filter((id) => among.has(id)));
  const rest = other.filter((id) => inOne.has(id));
  return [...inOne].every((id, index) => id === rest[index]);
}

/** Let go of the moves that are answered, and put the others into the order that is shown. */
function settle(
  previous: readonly string[],
  shown: readonly string[],
  projected: readonly string[],
  held: ReadonlyMap<string, number>
): ReorderState {
  if (held.size === 0) return showing(shown);

  const present = new Set(shown);
  // The items to measure by: on the page before and after, and not themselves on their way.
  const fixed = new Set(projected.filter((id) => present.has(id) && !held.has(id)));
  if (!hasSameOrder(previous, shown, fixed)) return showing(shown);

  const placed = new Set(fixed);
  const waiting = new Map<string, number>();
  for (const [id, moves] of held) {
    if (!present.has(id)) continue;
    if (before(shown, id, placed) === before(projected, id, placed)) {
      // An answer before the one to an earlier move comes from somebody else.
      if (waiting.size > 0 && shown !== previous) return showing(shown);
      placed.add(id);
      continue;
    }
    // It moved, and not to its place: the answer to an earlier one of its moves, or a place of the
    // application's own choice.
    const answered = before(shown, id, fixed) !== before(previous, id, fixed);
    if (answered && moves === 1) return showing(shown);
    waiting.set(id, answered ? moves - 1 : moves);
  }
  if (waiting.size === 0) return showing(shown);
  // Two waiting items changed places, and neither is where it was to go.
  const isAnswered = [...held].some(([id, moves]) => waiting.get(id) !== moves);
  if (!isAnswered && !hasSameOrder(previous, shown, present)) return showing(shown);

  // The waiting items go after the placed item they follow. Those at the start go before the one they
  // precede, so an item that has come to the start of the list meanwhile stays there.
  const beside = new Map<string | null, string[]>();
  let last: string | null = null;
  for (const id of projected) {
    if (placed.has(id)) last = id;
    else if (waiting.has(id)) beside.set(last, [...(beside.get(last) ?? []), id]);
  }
  const first = projected.find((id) => placed.has(id));
  const merged = first === undefined ? [...(beside.get(null) ?? [])] : [];
  for (const id of shown) {
    if (waiting.has(id)) continue;
    if (id === first) merged.push(...(beside.get(null) ?? []));
    merged.push(id, ...(beside.get(id) ?? []));
  }
  return { held: waiting, projected: merged, shown };
}
