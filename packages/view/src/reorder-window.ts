// The order of a long list, or of one that is only loaded in part, for the moves of `reorder.ts`. Pure.
// Internal: no entry point exports it.
//
// A move changes the order between two places and nowhere else. So `reorder.ts` gets only the rows around those
// places, up to `REACH` to each side, and one name that stands for all the rows of each part left out. A press
// costs the same in a list of a hundred rows and of a million, and a row that is not loaded needs no id.
//
// A name that stands for rows is no neighbour anybody can be told of: it is reported as `undefined`.
//
// Reasoning: packages/view/DESIGN.md, `reorder-window.ts`.
import {
  dropEarlierMove,
  moveItem,
  showing,
  showOrder,
  type Move,
  type MoveDirection,
  type ReorderState,
} from './reorder.js';

/** The rows of a list, by their rank from 0. */
export interface RankedRows {
  readonly count: number;
  /** The id of the row at `rank`, `undefined` while it is not loaded. */
  readonly idAt: (rank: number) => string | undefined; // parse-once-exempt: the id that `rowId` returns
}

/**
 * Detail of `item-move`: the item `id` goes from position `from` to position `to`, both from 0, and comes between
 * the items `previousId` and `nextId`. `null` means that there is none: the item is the first or the last.
 * `undefined` means that there is one whose row is not loaded, which happens only in an `<sb-table>` or
 * `<sb-virtual-list>` that has a part of its rows.
 */
export interface ItemMoveDetail extends Omit<Move, 'nextId' | 'previousId'> {
  /** The item after the new place. */
  readonly nextId: string | null | undefined; // parse-once-exempt: as in `Move`
  /** The item before the new place. */
  readonly previousId: string | null | undefined; // parse-once-exempt: as in `Move`
}

export interface WindowOrder {
  /** How many rows each name in the order stands for that is not the id of a row. */
  readonly gaps: ReadonlyMap<string, number>;
  readonly state: ReorderState;
}

/** How many rows to each side of a place are looked at. */
const REACH = 64;

/** What the rows before and after all the others are called. No row has such an id. */
const FIRST_GAP = '\0first';
const LAST_GAP = '\0last';

/** The order of `rows` around the places `ranks` and at both ends, where any row may be moved. */
function orderAround(
  { count, idAt }: RankedRows,
  ranks: readonly number[],
  reach: number
): { readonly gaps: ReadonlyMap<string, number>; readonly order: readonly string[] } {
  const gaps = new Map<string, number>();
  const order: string[] = [];
  let next = 0;
  const skipTo = (rank: number, id: string): void => {
    if (rank === next) return;
    // By the row after it, so that a gap of other rows never has the same name.
    const name = rank === count ? LAST_GAP : next === 0 ? FIRST_GAP : `\0${id}`;
    gaps.set(name, rank - next);
    order.push(name);
  };
  for (const rank of [0, ...ranks, count - 1].sort((a, b) => a - b)) {
    let start = rank;
    while (start > Math.max(next, rank - reach) && idAt(start - 1) !== undefined) start -= 1;
    const end = Math.min(count, rank + reach + 1);
    for (let at = Math.max(start, next); at < end; at += 1) {
      const id = idAt(at);
      if (id === undefined) break;
      skipTo(at, id);
      order.push(id);
      next = at + 1;
    }
  }
  skipTo(count, '');
  return { gaps, order };
}

/** The rank of what is at `index` of `order`. */
const rankAt = (
  order: readonly string[],
  gaps: ReadonlyMap<string, number>,
  index: number
): number => order.slice(0, index).reduce((rank, id) => rank + (gaps.get(id) ?? 1), 0);

/** The order with no move held, for a move that starts at the rank `from` and may end beside the row at
 * `beside`. */
export function windowAround(
  rows: RankedRows,
  from: number,
  beside = from,
  reach = REACH
): WindowOrder {
  const { gaps, order } = orderAround(rows, [from, beside], reach);
  return { gaps, state: showing(order) };
}

/** The ids whose places {@link showRows} has to know: the rows with a held move and where they are to go. */
export function placesOf({ gaps, state: { held, projected } }: WindowOrder): readonly string[] {
  return [...held.keys()].flatMap((id) => {
    const index = projected.indexOf(id);
    return [id, projected[index - 1], projected[index + 1]].filter(
      (other) => other !== undefined && !gaps.has(other)
    ) as string[];
  });
}

/** The list shows `rows` now. `ranks` has the places of {@link placesOf} that it still has. */
export function showRows(
  { state }: WindowOrder,
  rows: RankedRows,
  ranks: readonly number[],
  reach = REACH
): WindowOrder {
  const { gaps, order } = orderAround(rows, ranks, reach);
  const shown = showOrder(state, order);
  // A row on its way to an end goes there, also when the rows at that end were loaded only now.
  const toEnd = (id: string | undefined, index: number): ReorderState => {
    const at = shown.projected.indexOf(id!);
    if (at < 0 || at === index || !shown.held.has(id!)) return shown;
    return { ...shown, projected: shown.projected.toSpliced(at, 1).toSpliced(index, 0, id!) };
  };
  const first = state.projected[0];
  const isFirst = first !== undefined && state.held.has(first);
  return {
    gaps,
    state: isFirst ? toEnd(first, 0) : toEnd(state.projected.at(-1), order.length - 1),
  };
}

/** Where `id` is with the held moves in the order, and how it would move to `index`. `undefined` when that is
 * its place, or when the row it would pass is not loaded. */
function move(
  { gaps, state }: WindowOrder,
  id: string,
  index: number
): { readonly move: ItemMoveDetail; readonly order: WindowOrder } | undefined {
  const moved = moveItem(state, id, index);
  if (moved === undefined) return undefined;
  const { projected } = moved.state;
  const loaded = (other: string | null): string | null | undefined =>
    other !== null && gaps.has(other) ? undefined : other;
  return {
    move: {
      from: rankAt(state.projected, gaps, moved.move.from),
      id,
      nextId: loaded(moved.move.nextId),
      previousId: loaded(moved.move.previousId),
      to: rankAt(projected, gaps, projected.indexOf(id)),
    },
    order: { gaps, state: moved.state },
  };
}

export type WindowMove = ReturnType<typeof move>;

/** Move the row `id` in `direction`, to either end also past rows that are not loaded. */
export function moveToward(order: WindowOrder, id: string, direction: MoveDirection): WindowMove {
  const { projected } = order.state;
  const from = projected.indexOf(id);
  const to = {
    bottom: projected.length - 1,
    down: from + 1,
    top: 0,
    up: from - 1,
  }[direction];
  const passed = projected[to];
  if (from < 0 || passed === undefined) return undefined;
  const isGap = (other: string | undefined): boolean =>
    other !== undefined && order.gaps.has(other);
  // A later look at the rows could not tell a place right after a gap from one further into it.
  if (
    direction === 'down'
      ? isGap(passed)
      : direction === 'up' && (isGap(passed) || isGap(projected[to - 1]))
  ) {
    return undefined;
  }
  return move(order, id, to);
}

/** Move the row `id` right before or after the row `beside`. */
export function moveBeside(
  order: WindowOrder,
  id: string,
  beside: string,
  isAfter: boolean
): WindowMove {
  const at = order.state.projected.filter((other) => other !== id).indexOf(beside);
  return at < 0 ? undefined : move(order, id, isAfter ? at + 1 : at);
}

/** The rank of `id` with the held moves in the order, or -1. */
export function rankOf({ gaps, state: { projected } }: WindowOrder, id: string): number {
  const index = projected.indexOf(id);
  return index < 0 ? -1 : rankAt(projected, gaps, index);
}

/** Whether `rows` has the row of `move` at `rank` where the move put it: beside either of its two neighbours, so that a
 * row that came or went meanwhile changes nothing. */
export function isMoved({ count, idAt }: RankedRows, rank: number, move: ItemMoveDetail): boolean {
  const isBeside = (at: number, wanted: string | null | undefined): boolean =>
    wanted === null ? at < 0 || at >= count : wanted !== undefined && idAt(at) === wanted;
  return isBeside(rank - 1, move.previousId) || isBeside(rank + 1, move.nextId);
}

/** See {@link dropEarlierMove}. */
export const dropEarlier = (order: WindowOrder, id: string): WindowOrder => ({
  ...order,
  state: dropEarlierMove(order.state, id),
});
