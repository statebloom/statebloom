// Inline cell editing for `createVirtualList`. The editor itself renders in vlist-rows.ts; this
// module owns opening, closing, committing, and re-keying an open edit across deltas.
import {
  focusedElement,
  focusIsNowhere,
  releaseCell,
  scrollActiveCellIntoView,
} from './vlist-cells.js';
import { buildRankIdMaps, remapEditingIdentity } from './vlist-identity.js';
import { isShown, nearestShown, shownIndex } from './vlist-shown.js';
import {
  isRendered,
  nameCursor,
  rowAt,
  rowCells,
  syncCursorReference,
  type VListState,
} from './vlist-state.js';
import type { Column } from './vlist-types.js';

/**
 * Begin editing a cell of the focused row; the row effect focuses the editor. The cell is the
 * editable column `columnKey` names, else the active cell, else the row's first editable column.
 * A `columnKey` that names no editable column, a column hidden with CSS (its editor could not take
 * focus), and a row that is not rendered (outside the window, or past the viewport's slice of it, so
 * there is no host to edit in), make this a no-op.
 */
export function beginEdit<Row>(s: VListState<Row>, columnKey?: string): void {
  if (s.count === 0 || s.editing.peek()) return;
  const rank = s.selected.peek();
  const key = columnKey ?? s.activeColumn.peek();
  if (!isRendered(s, rank)) return;
  const cells = rowCells(s, rank);
  const col = s.columns.find((c, i) => {
    const cell = cells[i];
    return c.edit && (key === null || c.key === key) && cell && isShown(cell);
  });
  if (!col) return;
  s.editing.set({ columnKey: col.key, rank });
}

/**
 * Make the column `columnKey` the cursor row's active cell, or give focus back to the row with null.
 * `aria-activedescendant` follows.
 */
export function setActiveColumn<Row>(s: VListState<Row>, columnKey: string | null): void {
  s.activeColumn.set(columnKey);
  if (s.count === 0) return;
  nameCursor(s);
  scrollActiveCellIntoView(s);
}

/**
 * Move the active cell to the previous (`step` -1) or next (+1) shown column of the cursor row. Back
 * from the first one gives focus to the row, and on from the last stays put.
 */
export function moveActiveColumn<Row>(s: VListState<Row>, step: -1 | 1): void {
  const current = s.activeColumn.peek();
  const at = current === null ? -1 : s.columns.findIndex((c) => c.key === current);
  const next = shownIndex(rowCells(s, s.selected.peek()), at + step, step);
  if (next >= 0) setActiveColumn(s, s.columns[next]?.key ?? null);
  else if (step === -1 && at >= 0) setActiveColumn(s, null);
}

/** Make the first (`step` 1) or last (-1) shown cell of the cursor row the active one. */
export function moveToEndColumn<Row>(s: VListState<Row>, step: -1 | 1): void {
  const from = step === 1 ? 0 : s.columns.length - 1;
  const at = shownIndex(rowCells(s, s.selected.peek()), from, step);
  setActiveColumn(s, s.columns[at]?.key ?? null);
}

/**
 * Take the grid out of a column that CSS has hidden since it was entered (a narrower window, say).
 * The active cell moves to the nearest shown column, or back to the row when there is none. An open
 * editor commits, as when it loses focus, and a control in a cell gives focus back to the grid: the
 * browser may drop focus from a hidden element without telling anyone.
 */
export function leaveHiddenColumn<Row>(s: VListState<Row>): void {
  const active = s.activeColumn.peek();
  if (active !== null) {
    const at = s.columns.findIndex((c) => c.key === active);
    const next = nearestShown(rowCells(s, s.selected.peek()), at);
    if (next !== at) {
      s.activeColumn.set(s.columns[next]?.key ?? null);
      syncCursorReference(s);
      scrollActiveCellIntoView(s);
    }
  }
  if (s.entered !== null && !isShown(s.entered)) releaseCell(s);
  const edit = s.editing.peek();
  if (edit === null) return;
  const at = s.columns.findIndex((c) => c.key === edit.columnKey);
  const cell = rowCells(s, edit.rank)[at];
  if (cell && !isShown(cell)) leaveEditor(s);
}

/**
 * Close the open editor as when it loses focus, which commits its value, before its element goes: whether
 * a browser fires `blur` for a focused element that is removed or hidden differs. Without the row or the
 * editor there is nothing to commit.
 */
export function leaveEditor<Row>(s: VListState<Row>): void {
  const edit = s.editing.peek();
  if (edit === null) return;
  const editor = s.layer.querySelector<HTMLSelectElement>('select.cell-editor');
  const row = rowAt(s, edit.rank);
  const col = s.columns.find((c) => c.key === edit.columnKey);
  const refocus = focusIsNowhere(s) || focusedElement(s) === editor;
  if (editor && row !== null && col) commitEdit(s, edit.rank, row, col, editor.value, refocus);
  else endEdit(s, refocus);
}

/**
 * Close the editor. With `refocus` (the default) focus returns to the grid so roving navigation
 * resumes; the editor's blur passes false when focus is already moving to another element (Tab, or
 * a click on another control), which must keep it.
 */
export function endEdit<Row>(s: VListState<Row>, refocus = true): void {
  if (s.editing.peek() === null) return;
  s.editDraft = null;
  s.editing.set(null);
  if (refocus) s.container.focus();
}

export function cancelEdit<Row>(s: VListState<Row>): void {
  endEdit(s);
}

/**
 * Commit `value` for an edited cell; emits onEditCommit only when the value actually changed.
 * `refocus` is passed to {@link endEdit}.
 */
export function commitEdit<Row>(
  s: VListState<Row>,
  rank: number,
  row: Row,
  col: Column<Row>,
  value: string,
  refocus = true
): void {
  const changed = col.edit ? col.edit.value(row) !== value : false;
  endEdit(s, refocus);
  if (changed) s.options.onEditCommit?.({ columnKey: col.key, rank, row, value });
}

/**
 * Re-key the open inline editor to row identity across a position-changing delta, as
 * `remapCursorByIdentity` does for the cursor. The editor's rank is resolved back to the id it named
 * before the delta and forward to that id's new rank, so an edit in progress follows its row
 * instead of silently re-seeding from whatever row now occupies the old rank. When the edited row
 * is no longer in the window (moved off-screen or removed) the editor closes rather than guessing
 * at a replacement. No-op without `rowId`: editing then has no identity to track and stays purely
 * rank-based.
 */
export function remapEditingByIdentity<Row>(
  s: VListState<Row>,
  prevRows: ReadonlyArray<Row | null>,
  prevStart: number
): void {
  const rowId = s.options.rowId;
  const edit = s.editing.peek();
  if (!rowId || !edit) return;
  const { idByRank: prevIdByRank } = buildRankIdMaps(prevRows, prevStart, rowId);
  const { rankById: nextRankById } = buildRankIdMaps(s.rows, s.windowStart, rowId);
  const result = remapEditingIdentity(edit, prevIdByRank, nextRankById);
  if (result.action === 'close') endEdit(s); // the row left the window/result set: don't guess
  else if (result.action === 'move') {
    // The editor is re-created on the row's new host; carry the user's uncommitted choice
    // over from the live control (still the only editor in the DOM) instead of re-seeding it.
    const live = s.layer.querySelector<HTMLSelectElement>('select.cell-editor');
    if (live) s.editDraft = live.value;
    s.editing.set({ columnKey: edit.columnKey, rank: result.rank });
  }
}
