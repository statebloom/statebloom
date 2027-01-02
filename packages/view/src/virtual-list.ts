// Owned keyed + virtualized list renderer: a recycled pool of row elements, one
// fine-grained effect per row (only changed rows re-render), positioned by transform over a
// spacer for virtualization. lit-html provides the keyed row template; the signal core schedules.
//
// It consumes only ProjectionDelta<Row>, so swapping the renderer touches nothing below the
// projection boundary. Keyboard-first + pointer selection + ARIA grid semantics included.
//
// Module layout. This file is the entry point (`index.ts` re-exports all of it): the public
// types (declared in `virtual-list-types.ts`), `createVirtualList`, and the delta-apply step. The rest of the
// renderer lives in the `virtual-list-*` modules, each taking the per-instance `VirtualListState` (virtual-list-state.ts):
// the DOM scaffold (virtual-list-scaffold.ts), the row pool (virtual-list-rows.ts), the cursor and selection
// (virtual-list-selection.ts), inline editing (virtual-list-editing.ts), controls inside cells (virtual-list-cells.ts),
// the columns in view and the pinned ones (virtual-list-columns.ts), the row height (virtual-list-row-height.ts, and growing-rows.ts for
// rows that grow), the scroll position (virtual-list-scroll.ts), keyboard/pointer input (virtual-list-input.ts), the
// header row's keys (virtual-list-header.ts), the opt-in checkbox column (virtual-list-selection-column.ts), the
// opt-in handles by which rows are moved (virtual-list-reorder.ts, and reorderable-rows.ts for the rest), the
// opt-in keymap and row preview (virtual-list-keymap.ts), plus
// the pure layout (virtual-list-layout.ts) and identity-remap (virtual-list-identity.ts) cores.

import type { ProjectionDelta } from '@statebloom/boundaries';
import { VIRTUAL_LIST_ROW_IDENTITY } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { signal } from './signals.js';
import { applyDeltaToWindow } from './window-state.js';
import {
  handleCellBlur,
  handleCellFocus,
  handleCellMutations,
  observeCells,
} from './virtual-list-cells.js';
import {
  countPinnable,
  everyColumn,
  followColumns,
  measureColumns,
  mountPinnedHeaders,
  pinnedOrderReport,
} from './virtual-list-columns.js';
import {
  beginEdit,
  cancelEdit,
  leaveHiddenColumn,
  remapEditingByIdentity,
} from './virtual-list-editing.js';
import {
  createPointerInput,
  handleDoubleClick,
  handleFocus,
  handleKeydown,
} from './virtual-list-input.js';
import {
  EMPTY_SELECTION,
  findRanks,
  type WindowIdentity,
  windowIdentity,
} from './virtual-list-identity.js';
import { constantRows, placeAt } from './virtual-list-layout.js';
import { closePreview, endPreviewPress, followPreview } from './virtual-list-keymap.js';
import {
  awaitsSortedRows,
  cellCountReport,
  finishReorderAnimations,
  followViewport,
  placeHosts,
  renderWindow,
  slideReorderedRows,
} from './virtual-list-rows.js';
import {
  followGrowth,
  followPushedPosition,
  followRowHeight,
  mountRowHeight,
  remeasureRowHeight,
  setRowHeight,
} from './virtual-list-row-height.js';
import { rowReorderFor } from './virtual-list-reorder.js';
import { mountVirtualListScaffold } from './virtual-list-scaffold.js';
import { createScrollPosition } from './virtual-list-scroll.js';
import {
  mountSelectionColumn,
  SELECTION_COLUMN,
  selectionColumnReport,
} from './virtual-list-selection-column.js';
import {
  clampCursor,
  clearSelection,
  clipSelection,
  emitSelection,
  extendSelection,
  remapCursorByIdentity,
  selectAll,
  selectedRanks,
  selectIndex,
  selectRange,
  setSelection,
  toggleSelection,
  trackSelectionByIdentity,
} from './virtual-list-selection.js';
import { type EditingCell, isAtStart, type VirtualListState } from './virtual-list-state.js';
import type { VirtualList, VirtualListOptions } from './virtual-list-types.js';

export type {
  CellEditor,
  VirtualListColumn,
  EditCommit,
  SelectedRange,
  VirtualList,
  VirtualListKeymap,
  VirtualListOptions,
  VirtualListSelection,
  VirtualListSnapshot,
} from './virtual-list-types.js';
export type { ItemMoveDetail } from './reorder-window.js';

/**
 * True when a patch put a different row identity at any rank it changed (a re-rank, an insert, a
 * delete or a tombstone), false for a pure field edit. Only `changes` is read, so this costs O(k) for
 * k changes, independent of the window size. `next` is the window after the patch, so a later change to
 * the same rank is already folded in.
 */
function patchMovesRows(
  prev: WindowIdentity,
  next: WindowIdentity,
  changes: ReadonlyArray<{ readonly pos: number }>
): boolean {
  // A patch leaves the ranks of the window alone: one outside it has no row before or after.
  return changes.some(({ pos }) => prev.idByRank.get(pos) !== next.idByRank.get(pos));
}

/**
 * Per-instance sequence for row DOM ids, the same module-counter idiom this package uses for other
 * generated ids (`comboboxSeq`, `commandSeq`, …).
 */
let virtualListSeq = 0;

/** Builds the recycled, keyed, virtualized row pool described in {@link VirtualListOptions} and
 * returns the {@link VirtualList} handle a host drives it through. */
export function createVirtualList<Row>(options: VirtualListOptions<Row>): VirtualList<Row> {
  return createList(options).list;
}

/** {@link createVirtualList} with the list's state, which `createTable` adds its headers to. Not part of
 * the package's interface. */
export function createList<Row>(options: VirtualListOptions<Row>): {
  readonly list: VirtualList<Row>;
  readonly state: VirtualListState<Row>;
} {
  const { container, keymap } = options;

  // Row ids are namespaced per instance, not only per position within this list. With a bare
  // `row-${pos}` (`pos` is the rank within this list), two lists on one page would both emit
  // `row-0`, `row-1`, …, and every id-based resolution (`getElementById`, and the
  // `aria-activedescendant` written by `announce`) would land on whichever came first in document
  // order, i.e. possibly the other grid. A screen reader follows the id, not the DOM subtree, so a
  // user moving the cursor in the second grid would be told about a row in the first. Within one
  // list, at most one element carries a given row id (see the pool-host shedding block in
  // virtual-list-rows.ts). axe's `duplicate-id` rule is deprecated and `duplicate-id-aria` does not catch
  // this, so do not rely on an axe pass to detect a regression.
  //
  // `aria-activedescendant` is derived from the same helper as `host.id` so the two cannot drift
  // apart.
  const rowIdPrefix = `sb-virtual-list-${(virtualListSeq += 1)}`;
  // Without `rowId`, selection and an open editor are keyed by rank, so a live reorder can
  // move a selection or commit an edit against a different row. Tell the adopter once per list (dev
  // builds only; the bare NODE_ENV branch drops this from production bundles). A host with no
  // `process` (no-build import map) or a `process` shim without `env` has no dev signal and gets no
  // diagnostic; any other error is rethrown.
  try {
    if (
      process.env.NODE_ENV !== 'production' &&
      options.rowId === undefined &&
      (options.onSelectionChange !== undefined || options.onEditCommit !== undefined)
    ) {
      emitDiagnostic({
        code: VIRTUAL_LIST_ROW_IDENTITY.code,
        message:
          'createVirtualList: onSelectionChange/onEditCommit given without rowId — selection and edits are rank-based and can land on a different row after a reorder. ' +
          `Fix: pass rowId: (row) => row.id. See: ${VIRTUAL_LIST_ROW_IDENTITY.url}.`,
        severity: 'warn',
      });
    }
  } catch (error) {
    const noProcess =
      typeof process === 'undefined' && (error as Error | null)?.name === 'ReferenceError';
    const noEnv = typeof process !== 'undefined' && process.env == null;
    if (!noProcess && !noEnv) throw error;
  }
  const selectable = options.multiselectable === true;
  const hasSelectionColumn = selectable && options.selectionColumn === true;
  if (options.selectionColumn && !selectable) selectionColumnReport?.(container, 'multiselectable');
  const reorder = rowReorderFor(options);
  const selectableColumns = hasSelectionColumn
    ? [SELECTION_COLUMN, ...options.columns]
    : options.columns;
  const columns = reorder?.withHandles(selectableColumns) ?? selectableColumns;
  const scaffold = mountVirtualListScaffold(container, columns, selectable, options.label);
  const { restore } = options;
  const activeColumn = restore?.activeColumn ?? null;
  const s: VirtualListState<Row> = {
    options,
    container,
    columns,
    columnEdges: undefined,
    columnView: signal(everyColumn(columns.length)),
    pinnable: countPinnable(columns),
    header: scaffold.header,
    headerRow: null,
    headerSticks: true,
    // The height and the rows' layout are set by `mountRowHeight` below.
    headerHeight: 0,
    layout: constantRows(0),
    rowsMeasured: false,
    keptRows: -Infinity,
    scroll: createScrollPosition(
      container,
      scaffold.spacer,
      () => s.headerHeight,
      () => !s.headerSticks,
      () => placeHosts(s)
    ),
    restoresScroll: restore?.place ?? null,
    overscan: options.overscan ?? 8,
    layer: scaffold.layer,
    lifted: null,
    live: scaffold.live,
    rowDomId: (pos) => `${rowIdPrefix}-row-${pos}`,
    rowIdPrefix: `${rowIdPrefix}-row-`,
    namesCursor: restore?.namesCursor ?? false,
    namedRow: null,
    windowStart: 0,
    bound: null,
    received: { count: 0, rows: [], start: 0 },
    rows: [],
    count: 0,
    selected: signal(restore?.cursor ?? 0),
    activeColumn: signal(columns.some((c) => c.key === activeColumn) ? activeColumn : null),
    cursorSelects: signal(restore?.cursorSelects ?? true),
    selection: signal(restore?.selection ?? EMPTY_SELECTION),
    anchor: restore?.anchor ?? 0,
    editing: signal<EditingCell | null>(null),
    growth: null,
    editDraft: null,
    entered: null,
    cellObserver: new MutationObserver((records) => handleCellMutations(s, records)),
    pool: [],
    reorder: null,
    reorderAnimations: [],
    disposers: [],
    lastWindow: null,
    selectable,
    keepsSelection: hasSelectionColumn || (selectable && keymap?.keepSelection === true),
    selectionColumn: null,
    preview: null,
    previewPress: null,
  };
  mountPinnedHeaders(s);
  pinnedOrderReport?.(s);
  mountRowHeight(s);
  if (hasSelectionColumn) s.selectionColumn = mountSelectionColumn(s);
  if (reorder) s.reorder = reorder.mount(s, options.rowId!);

  const onScroll = (): void => {
    if (!followPushedPosition(s)) followViewport(s);
  };
  const onKeydown = (e: KeyboardEvent): void => handleKeydown(s, e);
  const onFocus = (e: FocusEvent): void => handleFocus(s, e);
  const onCellFocus = (e: FocusEvent): void => handleCellFocus(s, e);
  const onCellBlur = (e: FocusEvent): void => handleCellBlur(s, e);
  const onDoubleClick = (e: MouseEvent): void => handleDoubleClick(s, e);
  const onPreviewEnd = (e: FocusEvent | KeyboardEvent): void => endPreviewPress(s, e);
  const pointer = createPointerInput(s, container);
  container.addEventListener('scroll', onScroll, { passive: true });
  container.addEventListener('keydown', onKeydown);
  container.addEventListener('focus', onFocus);
  container.addEventListener('keyup', onPreviewEnd);
  container.addEventListener('blur', onPreviewEnd);
  container.addEventListener('pointerdown', pointer.notePointerDown, true);
  container.addEventListener('mousedown', pointer.handleMouseDown, true);
  container.addEventListener('pointerdown', pointer.handlePointerDown);
  container.addEventListener('click', pointer.handleClick);
  container.addEventListener('dblclick', onDoubleClick);
  // The row layer is the list's own and goes with it, so these need no removal.
  s.layer.addEventListener('focus', onCellFocus, true);
  s.layer.addEventListener('blur', onCellBlur, true);
  observeCells(s);
  // A measured viewport follows the container's height: a grown or shrunk container re-slices the
  // rows and re-requests its window, as a scroll does. Only a height change does so: the callback
  // the browser delivers right after `observe()` sees the height the list mounted at, so it never
  // emits the initial window, which the host owns. An explicit `viewportHeight` is fixed. Without
  // `ResizeObserver` the list re-slices on the next scroll. The width decides which columns are in view.
  //
  // The header cells are observed too: one that CSS hides loses its box, which is how the list learns
  // that the column it has focus in is gone. The header row itself changes its size with a gap between
  // the columns, and with a length that it carries to measure the rows from. Only in that case are the
  // page's fonts listened to.
  let observedHeight = container.clientHeight;
  const resizeObserver =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          leaveHiddenColumn(s);
          s.headerRow?.leaveHidden();
          measureColumns(s);
          followColumns(s);
          // Also a grid that got its width only now.
          cellCountReport?.(s);
          const followed = followRowHeight(s);
          if (options.viewportHeight !== undefined) return;
          const height = container.clientHeight;
          if (height === observedHeight) return;
          observedHeight = height;
          if (s.growth) s.growth.renderLater();
          else if (!followed) followViewport(s);
        })
      : null;
  for (const el of [container, s.header, ...s.header.children]) resizeObserver?.observe(el);
  // Missing in an environment without layout.
  const fonts = container.ownerDocument.fonts as FontFaceSet | undefined;
  const onFontLoaded = (): void => remeasureRowHeight(s);
  const watchRowHeight = (): void => {
    if (s.rowsMeasured) fonts?.addEventListener('loadingdone', onFontLoaded);
    else fonts?.removeEventListener('loadingdone', onFontLoaded);
  };
  if (s.rowsMeasured) watchRowHeight();

  const list: VirtualList<Row> = {
    apply(delta) {
      const { growth } = s;
      applyDelta(s, delta);
      if (growth !== s.growth) watchRowHeight();
    },
    moveSelection(delta) {
      selectIndex(s, s.selected.peek() + delta);
    },
    beginEdit: (columnKey) => beginEdit(s, columnKey),
    cancelEdit: () => cancelEdit(s),
    clearSelection: () => clearSelection(s),
    closePreview: () => closePreview(s),
    extendSelection: (delta) => extendSelection(s, delta),
    selectAll: () => selectAll(s),
    selectRange: (rank) => selectRange(s, rank),
    selectIndex: (rank) => selectIndex(s, rank),
    setRowHeight(rowHeight) {
      setRowHeight(s, rowHeight);
      watchRowHeight();
    },
    setSelection: (selection) => setSelection(s, selection),
    snapshot() {
      // A container that left the document has dropped its own.
      const offset = container.isConnected ? s.scroll.now() : s.scroll.offset;
      return {
        activeColumn: s.activeColumn.peek(),
        anchor: s.anchor,
        cursor: s.selected.peek(),
        cursorSelects: s.cursorSelects.peek(),
        namesCursor: s.namesCursor,
        place: isAtStart(s, offset) ? null : placeAt(s.layout, offset),
        selection: s.selection.peek(),
      };
    },
    toggleSelection: (rank) => toggleSelection(s, rank),
    get editing() {
      return s.editing.peek();
    },
    get selectedRank() {
      return s.selected.peek();
    },
    get selectedRanks() {
      return selectedRanks(s);
    },
    dispose() {
      s.reorder?.dispose();
      finishReorderAnimations(s);
      s.growth?.dispose();
      s.scroll.dispose();
      for (const dispose of s.disposers) dispose();
      container.removeEventListener('scroll', onScroll);
      container.removeEventListener('keydown', onKeydown);
      container.removeEventListener('focus', onFocus);
      container.removeEventListener('keyup', onPreviewEnd);
      container.removeEventListener('blur', onPreviewEnd);
      container.removeEventListener('pointerdown', pointer.notePointerDown, true);
      container.removeEventListener('mousedown', pointer.handleMouseDown, true);
      container.removeEventListener('pointerdown', pointer.handlePointerDown);
      container.removeEventListener('click', pointer.handleClick);
      container.removeEventListener('dblclick', onDoubleClick);
      pointer.cancel();
      resizeObserver?.disconnect();
      if (s.rowsMeasured) fonts?.removeEventListener('loadingdone', onFontLoaded);
      s.cellObserver.disconnect();
      scaffold.unmount();
    },
  };
  return { list, state: s };
}

/** Fold one projection delta into the window and re-render it (`VirtualList.apply`). */
function applyDelta<Row>(s: VirtualListState<Row>, delta: ProjectionDelta<Row>): void {
  const { rowId } = s.options;
  // The window as it was before this delta, whenever `rowId` opts into identity tracking.
  // `applyDeltaToWindow` always returns a fresh `rows` array and never mutates the one it is given,
  // so holding the reference is a snapshot. Non-opted-in callers pay nothing.
  const prev = rowId && windowIdentity(s.rows, s.windowStart, s.count, rowId);
  const { bound, count: prevCount, layout, windowStart: prevStart } = s;
  const { shift } = s.scroll;
  // The first rows of a list slide nowhere, and `GridView` gives a new one those it had before.
  const sorted = bound !== null && delta.kind !== 'count' && awaitsSortedRows.delete(s.container);
  // Shared window arithmetic: the same reducer `coalesce.ts` uses to fold a burst of deltas after a
  // reset, so the two cannot drift apart. Do not inline a second copy of this logic here.
  const { count, rows, start } = (s.received = applyDeltaToWindow(s.received, delta));
  s.windowStart = start;
  s.rows = start + rows.length > count ? rows.slice(0, Math.max(0, count - start)) : rows;
  s.count = count;
  // The other side of the step. Everything below that follows rows shares these two.
  const next = rowId && windowIdentity(s.rows, s.windowStart, s.count, rowId);
  // A patch that keeps every changed rank's row identity (a field edit) leaves every id at its rank:
  // nothing was re-ranked, and the cursor, anchor and editor stay where they are. Checking that
  // costs O(changes); the work it skips reads the whole window.
  const movesRows =
    prev !== undefined &&
    next !== undefined &&
    delta.kind !== 'count' &&
    (delta.kind !== 'patch' || patchMovesRows(prev, next, delta.changes));
  // Re-key cursor/anchor/editor and carry the selection before rendering, so the row effects paint
  // the remapped `aria-selected`/cursor state, then fire the `onSelectionChange` seam once if the
  // selection or what it reports changed.
  if (movesRows) {
    const { idByRank } = prev;
    const ranks = [s.selected.peek(), s.anchor, s.editing.peek()?.rank ?? -1];
    const rankById = findRanks(
      next,
      ranks.map((rank) => idByRank.get(rank))
    );
    remapCursorByIdentity(s, idByRank, rankById);
    remapEditingByIdentity(s, idByRank, rankById);
  }
  // Not while a restored list still waits for its first rows.
  if (s.count > 0 || prevCount > 0) clampCursor(s);
  // The selection also depends on the result size (a window that now holds the whole result drops the
  // selected ids it lacks), so a field edit skips it only when the count is unchanged too.
  if (prev && next && (movesRows || s.count !== prevCount)) {
    const reports = trackSelectionByIdentity(s, prev, next);
    followGrowth(s, prev, next);
    if (reports) emitSelection(s); // last, since the host may apply another delta from it
  } else if (!rowId && clipSelection(s)) emitSelection(s);
  s.reorder?.follow();
  // Also closes the editor if its row is no longer rendered (see virtual-list-rows.ts `renderRows`).
  renderWindow(s);
  // The delta is already committed; the slide only animates it, so input is never held back. Another window
  // is a scroll: its hosts show other ranks, which slides would carry away.
  // While the user has a row in hand, reorder-pointer.ts moves the rows.
  if (sorted || s.lifted || s.windowStart !== prevStart) finishReorderAnimations(s);
  else if (movesRows && rowId) {
    slideReorderedRows(
      s,
      { bound, count: prevCount, layout, shift, windowStart: prevStart },
      rowId
    );
  }
  followPreview(s);
  s.selectionColumn?.sync();
  s.headerRow?.refresh();
  s.reorder?.followed();
}
