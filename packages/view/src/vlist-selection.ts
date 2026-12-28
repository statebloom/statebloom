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
} from './vlist-identity.js';
import { followPreview } from './vlist-keymap.js';
import { clamp } from './vlist-layout.js';
import { listRanks, ranksBefore, toggleRank } from './vlist-ranks.js';
import { followViewport } from './vlist-rows.js';
import { announce, rowAt, scrollIntoView, type VListState } from './vlist-state.js';
import type { VirtualListSelection } from './vlist-types.js';

/**
 * The selection as ranks, sorted ascending (`VirtualList.selectedRanks`). In the normal mode: every
 * selected row whose position is known (see {@link SelectionModel}). After `selectAll()`: every rank
 * of the result except the deselected rows whose position is known, built on demand.
 */
export function selectedRanks<Row>(s: VListState<Row>): number[] {
  const sel = s.selection.peek();
  const marked = new Set(listRanks(sel.ranks));
  for (const rank of sel.ids.values()) if (rank !== null) marked.add(rank);
  if (!sel.all) return [...marked].sort((a, b) => a - b);
  const ranks: number[] = [];
  for (let rank = 0; rank < s.count; rank++) if (!marked.has(rank)) ranks.push(rank);
  return ranks;
}

/** Fire `onSelectionChange` with the current selection (see `VirtualListOptions`). */
export function emitSelection<Row>(s: VListState<Row>): void {
  const notify = s.options.onSelectionChange;
  if (!notify) return;
  const rowId = s.options.rowId;
  if (!rowId) {
    const ranks = selectedRanks(s);
    notify(
      ranks,
      ranks.map((r) => rowAt(s, r)),
      undefined
    );
    return;
  }
  const sel = s.selection.peek();
  if (sel.all) {
    // Select-all is reported as the flag plus the ids deselected since, never as a list of the
    // result's ids; `ranks`/`rows`/`ids` cover the window's selected rows.
    const ranks: number[] = [];
    const rows: Row[] = [];
    const ids: string[] = [];
    s.rows.forEach((row, i) => {
      if (!row) return;
      const id = rowId(row);
      const rank = s.windowStart + i;
      if (!selectionHas(sel, rank, id)) return;
      ranks.push(rank);
      rows.push(row);
      ids.push(id);
    });
    notify(ranks, rows, ids, { except: [...sel.ids.keys()] });
    return;
  }
  // `ids` is the selection; ranks cover the rows whose position is known. Ids are listed in rank
  // order, then those whose position is unknown. A windowed id's rank is the rank its row holds in
  // this same window, so `ids` never disagrees with `rows`.
  const positioned: Array<[string, number]> = [];
  const ids: string[] = [];
  const unpositioned: string[] = [];
  for (const [id, rank] of sel.ids) {
    if (rank === null) unpositioned.push(id);
    else positioned.push([id, rank]);
  }
  positioned.sort((a, b) => a[1] - b[1]);
  for (const [id] of positioned) ids.push(id);
  ids.push(...unpositioned);
  const ranks = [...positioned.map(([, rank]) => rank), ...listRanks(sel.ranks)].sort(
    (a, b) => a - b
  );
  notify(
    ranks,
    ranks.map((r) => rowAt(s, r)),
    ids
  );
}

/**
 * Re-key the roving cursor and the range anchor to row identity across a position-changing delta.
 * Each is resolved back to the id it named before the delta and forward to that id's new rank; see
 * `remapCursorIdentity`.
 */
export function remapCursorByIdentity<Row>(
  s: VListState<Row>,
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
export function clampCursor<Row>(s: VListState<Row>): void {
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
  s: VListState<Row>,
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
export function clipSelection<Row>(s: VListState<Row>): boolean {
  const sel = s.selection.peek();
  const ranks = ranksBefore(sel.ranks, s.count);
  if (ranks === sel.ranks) return false;
  shrinkSelection(s, { ...sel, ranks });
  return true;
}

/** Take over what a delta left of the selection. */
function shrinkSelection<Row>(s: VListState<Row>, selection: SelectionModel): void {
  s.selection.set(selection);
  // The delta removed every row the user picked; the cursor fallback would now mark the
  // neighbour the cursor clamped onto as selected. Suspend it until the next selection gesture.
  if (isSelectionEmpty(selection)) s.cursorSelects.set(false);
}

/**
 * Move the cursor to `rank`, scroll/announce it, and collapse any explicit multi-selection (unless
 * the keymap keeps it).
 */
export function selectIndex<Row>(s: VListState<Row>, rank: number): void {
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
  s.options.onSelect?.(next, rowAt(s, next));
  followPreview(s);
  followViewport(s); // the cursor may have scrolled: re-slice the rows and re-request
}

/** Move the cursor without disturbing the selection set (used by range-extend). */
function moveCursor<Row>(s: VListState<Row>, rank: number): void {
  // A single signal write here (`selected.set`), but batch() so a caller that wraps this
  // in its own batch (e.g. toggleSelection/selectRange) nests into one outer flush instead of an
  // extra intermediate one.
  batch(() => {
    const next = clamp(rank, 0, s.count - 1);
    s.selected.set(next);
    scrollIntoView(s, next);
    announce(s, next);
    s.options.onSelect?.(next, rowAt(s, next));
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
export function moveFocus<Row>(s: VListState<Row>, rank: number): void {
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
function keepCursorRow<Row>(s: VListState<Row>): boolean {
  const sel = s.selection.peek();
  const from = s.selected.peek();
  if (s.keepsSelection || !isSelectionEmpty(sel) || !s.cursorSelects.peek() || from >= s.count) {
    return false;
  }
  const id = idAt(s, sel, from);
  s.selection.set(
    id === undefined
      ? { all: false, ids: new Map(), ranks: [from, from + 1] }
      : { all: false, ids: new Map([[id, from]]), ranks: [] }
  );
  return true;
}

/**
 * Ctrl/Cmd+click on `rank`: {@link toggleSelection}, except that with nothing explicitly selected
 * the cursor row stays selected, as it does for Ctrl/Cmd+Arrow ({@link moveFocus}). A click on the
 * cursor row itself only toggles it.
 */
export function toggleSelectionFromPointer<Row>(s: VListState<Row>, rank: number): void {
  if (s.count === 0) return;
  batch(() => {
    if (rank !== s.selected.peek()) keepCursorRow(s);
    toggleSelection(s, rank);
  });
}

/** The id of the row at `rank`: its windowed row's, else a selected id last seen there. */
function idAt<Row>(s: VListState<Row>, sel: SelectionModel, rank: number): string | undefined {
  const rowId = s.options.rowId;
  if (!rowId) return undefined;
  const row = rowAt(s, rank);
  if (row) return rowId(row);
  for (const [id, known] of sel.ids) if (known === rank) return id;
  return undefined;
}

export function toggleSelection<Row>(s: VListState<Row>, rank?: number): void {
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
      if (ids.has(id)) ids.delete(id);
      else ids.set(id, r);
      s.selection.set({ all: sel.all, ids, ranks: sel.ranks });
    } else {
      s.selection.set({ all: sel.all, ids: sel.ids, ranks: toggleRank(sel.ranks, r) });
    }
    s.cursorSelects.set(true);
    s.anchor = r;
    moveCursor(s, r);
    emitSelection(s);
  });
}

export function selectRange<Row>(s: VListState<Row>, rank: number): void {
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

export function extendSelection<Row>(s: VListState<Row>, delta: number): void {
  if (s.count === 0) return;
  selectRange(s, s.selected.peek() + delta); // selectRange is itself batched
}

/** Select every row of the result as a flag: no per-rank entries, whatever the count. */
export function selectAll<Row>(s: VListState<Row>): void {
  if (s.count === 0) return;
  batch(() => {
    s.selection.set({ all: true, ids: new Map(), ranks: [] });
    s.cursorSelects.set(true);
    emitSelection(s);
  });
}

/** Replace the selection without a gesture (see `VirtualList.setSelection`). */
export function setSelection<Row>(s: VListState<Row>, next: VirtualListSelection): void {
  const { rowId } = s.options;
  if (!rowId) return;
  const all = 'except' in next;
  const keys = new Set(all ? next.except : next);
  const sel = s.selection.peek();
  if (
    sel.all === all &&
    sel.ranks.length === 0 &&
    sel.ids.size === keys.size &&
    [...keys].every((id) => sel.ids.has(id))
  ) {
    return;
  }
  const rankById = findRanks(windowIdentity(s.rows, s.windowStart, s.count, rowId), keys);
  const ids = new Map([...keys].map((id) => [id, rankById.get(id) ?? sel.ids.get(id) ?? null]));
  batch(() => {
    s.selection.set({ all, ids, ranks: [] });
    s.cursorSelects.set(true);
  });
}

export function clearSelection<Row>(s: VListState<Row>): void {
  if (isSelectionEmpty(s.selection.peek())) return;
  batch(() => {
    s.selection.set(EMPTY_SELECTION);
    s.cursorSelects.set(true);
    emitSelection(s);
  });
}
