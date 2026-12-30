// The roving cursor and multi-selection of `createVirtualList`: user-gesture moves, the
// `onSelectionChange` seam, and carrying the cursor and the selection across a delta by row
// identity.
import { batch } from './signals.js';
import {
  EMPTY_SELECTION,
  findRanks,
  isSelectionEmpty,
  remapCursorIdentity,
  resolveRanks,
  selectionHas,
  type SelectionModel,
  trackSelection,
  type WindowIdentity,
  windowIdentity,
} from './virtual-list-identity.js';
import { followPreview } from './virtual-list-keymap.js';
import { clamp } from './virtual-list-layout.js';
import {
  fromRanges,
  listRanks,
  ranksBefore,
  takeRanks,
  toggleRanks,
  toRanges,
} from './virtual-list-ranks.js';
import { followViewport } from './virtual-list-rows.js';
import { announce, rowAt, scrollIntoView, type VirtualListState } from './virtual-list-state.js';
import type { SelectedRange, VirtualListSelection } from './virtual-list-types.js';

/**
 * The selection as ranks, sorted ascending (`VirtualList.selectedRanks`). In the normal mode: every
 * selected row whose position is known (see {@link SelectionModel}). After `selectAll()`: every rank
 * of the result except the deselected rows whose position is known. Each read builds an entry for
 * every rank, so nothing in the list reads it.
 */
export function selectedRanks<Row>(s: VirtualListState<Row>): number[] {
  const sel = s.selection.peek();
  const marked = new Set(listRanks(sel.ranks));
  for (const rank of sel.ids.values()) if (rank !== null) marked.add(rank);
  return sel.all
    ? listRanks([0, s.count]).filter((rank) => !marked.has(rank))
    : [...marked].sort((a, b) => a - b);
}

/** Fire `onSelectionChange` with the current selection (see `VirtualListOptions`). */
export function emitSelection<Row>(s: VirtualListState<Row>): void {
  const notify = s.options.onSelectionChange;
  if (!notify) return;
  const { rowId } = s.options;
  const sel = s.selection.peek();
  const ranks: number[] = [];
  const rows: Row[] = [];
  /** Report the row at `rank`, if it is loaded. */
  const add = (rank: number): boolean => {
    const row = rowAt(s, rank);
    if (row) {
      ranks.push(rank);
      rows.push(row);
    }
    return row !== null;
  };
  const ids: string[] = [];
  let all:
    | { readonly except: readonly string[]; readonly pending: readonly SelectedRange[] }
    | undefined;
  // With `rowId`, a rank leaves these for `sel.ids` as soon as its row is loaded.
  let pending = sel.ranks;
  if (!rowId) {
    if (sel.all) pending = toggleRanks(pending, 0, s.count);
    pending = takeRanks(pending, s.windowStart, s.windowStart + s.rows.length, add);
  } else if (sel.all) {
    // Select-all is reported as the flag plus the ids and ranks deselected since, never as a list of
    // the result's ids; `ranks`/`rows`/`ids` cover the window's selected rows.
    all = { except: [...sel.ids.keys()], pending: toRanges(pending) };
    pending = [];
    s.rows.forEach((row, i) => {
      if (!row) return;
      const id = rowId(row);
      const rank = s.windowStart + i;
      if (selectionHas(sel, rank, id) && add(rank)) ids.push(id);
    });
  } else {
    // `ids` are the rows the list knows, in rank order, then those whose position is unknown; ranks
    // cover the others. A windowed id's rank is the rank its row holds in this same window, so `ids`
    // never disagrees with `rows`.
    const known = [...sel.ids].sort(([, a], [, b]) => (a ?? s.count) - (b ?? s.count));
    for (const [id, rank] of known) {
      ids.push(id);
      if (rank !== null && !add(rank)) ranks.push(rank);
    }
  }
  notify(ranks, rows, rowId && ids, all, toRanges(pending));
}

/**
 * Re-key the roving cursor and the range anchor to row identity across a position-changing delta.
 * Each is resolved back to the id it named before the delta and forward to that id's new rank; see
 * `remapCursorIdentity`.
 */
export function remapCursorByIdentity<Row>(
  s: VirtualListState<Row>,
  prevIdByRank: WindowIdentity['idByRank'],
  nextRankById: WindowIdentity['rankById']
): void {
  const result = remapCursorIdentity(
    { anchor: s.anchor, cursor: s.selected.peek() },
    prevIdByRank,
    nextRankById,
    s.count
  );
  if (result.cursorChanged) {
    s.selected.set(result.cursor);
    // The window render that follows every delta writes the reference.
    if (s.count > 0) s.namesCursor = true;
  }
  s.anchor = result.anchor; // unconditional self-assignment is free (plain field).
}

/** Keep the roving cursor and the range anchor on rows of the result, which may have shrunk. */
export function clampCursor<Row>(s: VirtualListState<Row>): void {
  const last = Math.max(0, s.count - 1);
  s.anchor = Math.min(s.anchor, last);
  if (s.selected.peek() <= last) return;
  s.selected.set(last);
  if (s.count > 0) s.namesCursor = true;
}

/**
 * Carry the id-keyed selection across one delta (see `trackSelection`); during select-all the
 * keys are its exceptions. Returns true when `onSelectionChange` has something new to report; the
 * caller fires it once.
 */
export function trackSelectionByIdentity<Row>(
  s: VirtualListState<Row>,
  prev: WindowIdentity,
  next: WindowIdentity
): boolean {
  const track = trackSelection(s.selection.peek(), prev, next);
  if (track.changed) shrinkSelection(s, track.selection);
  return track.changed;
}

/**
 * The same without `rowId`: a selection by rank keeps its ranks across a delta, but for those past the end of
 * the result.
 */
export function clipSelection<Row>(s: VirtualListState<Row>): boolean {
  const sel = s.selection.peek();
  const ranks = ranksBefore(sel.ranks, s.count);
  if (ranks === sel.ranks) return false;
  shrinkSelection(s, { ...sel, ranks });
  return true;
}

/** Take over what a delta left of the selection. */
function shrinkSelection<Row>(s: VirtualListState<Row>, selection: SelectionModel): void {
  s.selection.set(selection);
  // The delta removed every row the user picked; the cursor fallback would now mark the
  // neighbour the cursor clamped onto as selected. Suspend it until the next selection gesture.
  if (isSelectionEmpty(selection)) s.cursorSelects.set(false);
}

/**
 * Move the cursor to `rank`, scroll/announce it, and collapse any explicit multi-selection (unless
 * the keymap keeps it).
 */
export function selectIndex<Row>(s: VirtualListState<Row>, rank: number): void {
  if (s.count === 0) return;
  const next = clamp(rank, 0, s.count - 1);
  s.selected.set(next);
  s.cursorSelects.set(true);
  s.anchor = next;
  // Plain navigation collapses a multi-selection back to cursor-follow (single-select parity).
  if (!s.keepsSelection && !isSelectionEmpty(s.selection.peek())) {
    s.selection.set(EMPTY_SELECTION);
    emitSelection(s);
  }
  scrollIntoView(s, next);
  announce(s, next);
  s.options.onCursorChange?.(next, rowAt(s, next));
  followPreview(s);
  followViewport(s); // the cursor may have scrolled: re-slice the rows and re-request
}

/** Move the cursor without disturbing the selection set (used by range-extend). */
function moveCursor<Row>(s: VirtualListState<Row>, rank: number): void {
  // A single signal write here (`selected.set`), but batch() so a caller that wraps this
  // in its own batch (e.g. toggleSelection/selectRange) nests into one outer flush instead of an
  // extra intermediate one.
  batch(() => {
    const next = clamp(rank, 0, s.count - 1);
    s.selected.set(next);
    scrollIntoView(s, next);
    announce(s, next);
    s.options.onCursorChange?.(next, rowAt(s, next));
    followPreview(s);
    followViewport(s);
  });
}

/**
 * Move the cursor to `rank` and leave the selection as it is (Ctrl/Cmd+Arrow), so Space can then
 * toggle a row that is not next to the others. While the selection is empty the cursor row counts
 * as selected (the single-select fallback); that row is first written into the selection, so the
 * move neither unselects it nor selects the row the cursor lands on. In a list nothing selects in,
 * where `aria-selected` only marks the cursor row, this is a plain move.
 */
export function moveFocus<Row>(s: VirtualListState<Row>, rank: number): void {
  if (s.count === 0) return;
  if (!s.selectable) {
    selectIndex(s, rank);
    return;
  }
  batch(() => {
    const keep = keepCursorRow(s);
    moveCursor(s, rank);
    if (keep) emitSelection(s);
  });
}

/**
 * While the selection is empty the cursor row counts as selected (the single-select fallback);
 * write that row into the selection, so a move or toggle elsewhere does not drop it. Returns true
 * when it wrote the row, in which case the caller emits the selection change. Does not emit itself.
 */
function keepCursorRow<Row>(s: VirtualListState<Row>): boolean {
  const sel = s.selection.peek();
  const from = s.selected.peek();
  if (s.keepsSelection || !isSelectionEmpty(sel) || !s.cursorSelects.peek() || from >= s.count) {
    return false;
  }
  const id = idAt(s, sel, from);
  s.selection.set(
    id === undefined ? { ...sel, ranks: [from, from + 1] } : { ...sel, ids: new Map([[id, from]]) }
  );
  return true;
}

/**
 * Ctrl/Cmd+click on `rank`: {@link toggleSelection}, except that with nothing explicitly selected
 * the cursor row stays selected, as it does for Ctrl/Cmd+Arrow ({@link moveFocus}). A click on the
 * cursor row itself only toggles it.
 */
export function toggleSelectionFromPointer<Row>(s: VirtualListState<Row>, rank: number): void {
  if (s.count === 0) return;
  batch(() => {
    if (rank !== s.selected.peek()) keepCursorRow(s);
    toggleSelection(s, rank);
  });
}

/** The id of the row at `rank`: its windowed row's, else a selected id last seen there. */
function idAt<Row>(
  s: VirtualListState<Row>,
  sel: SelectionModel,
  rank: number
): string | undefined {
  const rowId = s.options.rowId;
  if (!rowId) return undefined;
  const row = rowAt(s, rank);
  if (row) return rowId(row);
  for (const [id, known] of sel.ids) if (known === rank) return id;
  return undefined;
}

export function toggleSelection<Row>(s: VirtualListState<Row>, rank?: number): void {
  if (s.count === 0) return;
  // `selection.set` then `moveCursor`'s `selected.set` are two writes that, un-batched, would each
  // flush the affected rows' render effect, rendering the new selection against the old cursor.
  // batch() coalesces both into a single flush (nests safely with moveCursor's own batch).
  batch(() => {
    const r = clamp(rank ?? s.selected.peek(), 0, s.count - 1);
    const sel = s.selection.peek();
    // Flipping the key flips membership in both modes (in select-all the keys are the exceptions).
    const id = idAt(s, sel, r);
    if (id !== undefined) {
      const ids = new Map(sel.ids);
      if (!ids.delete(id)) ids.set(id, r);
      s.selection.set({ ...sel, ids });
    } else {
      s.selection.set({ ...sel, ranks: toggleRanks(sel.ranks, r, r + 1) });
    }
    s.cursorSelects.set(true);
    s.anchor = r;
    moveCursor(s, r);
    emitSelection(s);
  });
}

export function selectRange<Row>(s: VirtualListState<Row>, rank: number): void {
  if (s.count === 0) return;
  // Same torn-render hazard as toggleSelection: the range write and the cursor-follow
  // write are coalesced into one flush.
  batch(() => {
    const target = clamp(rank, 0, s.count - 1);
    const band = [Math.min(s.anchor, target), Math.max(s.anchor, target) + 1];
    const { rowId } = s.options;
    const ids = new Map<string, number | null>();
    const ranks = rowId
      ? resolveRanks(band, windowIdentity(s.rows, s.windowStart, s.count, rowId), ids)
      : band;
    s.selection.set({ all: false, ids, ranks });
    s.cursorSelects.set(true);
    moveCursor(s, target); // cursor follows the range head; anchor stays put
    emitSelection(s);
  });
}

export function extendSelection<Row>(s: VirtualListState<Row>, delta: number): void {
  if (s.count === 0) return;
  selectRange(s, s.selected.peek() + delta); // selectRange is itself batched
}

/** Select every row of the result as a flag: no per-rank entries, whatever the count. */
export function selectAll<Row>(s: VirtualListState<Row>): void {
  if (s.count === 0) return;
  batch(() => {
    s.selection.set({ ...EMPTY_SELECTION, all: true });
    s.cursorSelects.set(true);
    emitSelection(s);
  });
}

/** Replace the selection without a gesture (see `VirtualList.setSelection`). */
export function setSelection<Row>(s: VirtualListState<Row>, next: VirtualListSelection): void {
  const { rowId } = s.options;
  if (!rowId) return;
  const all = 'except' in next;
  const named = all ? next.except : next;
  const sel = s.selection.peek();
  const identity = windowIdentity(s.rows, s.windowStart, s.count, rowId);
  const rankById = findRanks(identity, named);
  const ids = new Map(named.map((id) => [id, rankById.get(id) ?? sel.ids.get(id) ?? null]));
  const ranks = resolveRanks(fromRanges((all && next.pending) || []), identity, ids);
  if (
    sel.all === all &&
    String(sel.ranks) === String(ranks) &&
    sel.ids.size === ids.size &&
    [...ids.keys()].every((id) => sel.ids.has(id))
  ) {
    return;
  }
  batch(() => {
    s.selection.set({ all, ids, ranks });
    s.cursorSelects.set(true);
  });
}

export function clearSelection<Row>(s: VirtualListState<Row>): void {
  if (isSelectionEmpty(s.selection.peek())) return;
  batch(() => {
    s.selection.set(EMPTY_SELECTION);
    s.cursorSelects.set(true);
    emitSelection(s);
  });
}
