// Owned keyed + virtualized list renderer: a recycled pool of row elements, one
// fine-grained effect per row (only changed rows re-render), positioned by transform over a
// spacer for virtualization. lit-html provides the keyed row template; the signal core schedules.
//
// It consumes only ProjectionDelta<Row>, so swapping the renderer touches nothing below the
// projection boundary. Keyboard-first + pointer selection + ARIA grid semantics included.
//
// Module layout. This file is the entry point (`index.ts` re-exports all of it): the public
// types (declared in `vlist-types.ts`), `createVirtualList`, and the delta-apply step. The rest of the
// renderer lives in the `vlist-*` modules, each taking the per-instance `VListState` (vlist-state.ts):
// the DOM scaffold (vlist-scaffold.ts), the row pool (vlist-rows.ts), the cursor and selection
// (vlist-selection.ts), inline editing (vlist-editing.ts), controls inside cells (vlist-cells.ts),
// the columns in view (vlist-columns.ts), the row height (vlist-row-height.ts, and growing-rows.ts for
// rows that grow), the scroll position (vlist-scroll.ts), keyboard/pointer input (vlist-input.ts), the
// header row's keys (vlist-header.ts), the opt-in checkbox column (vlist-selection-column.ts), the
// opt-in keymap and row preview (vlist-keymap.ts), plus
// the pure layout (vlist-layout.ts) and identity-remap (vlist-identity.ts) cores.

import type { ProjectionDelta } from '@statebloom/boundaries';
import { VLIST_RANK_IDENTITY } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { prefersReducedMotion } from './environment.js';
import { signal } from './signals.js';
import { applyDeltaToWindow } from './window-state.js';
import {
  handleCellBlur,
  handleCellFocus,
  handleCellMutations,
  observeCells,
} from './vlist-cells.js';
import { everyColumn, followColumns, measureColumns } from './vlist-columns.js';
import {
  beginEdit,
  cancelEdit,
  leaveHiddenColumn,
  remapEditingByIdentity,
} from './vlist-editing.js';
import {
  createPointerInput,
  handleDoubleClick,
  handleFocus,
  handleKeydown,
} from './vlist-input.js';
import { EMPTY_SELECTION } from './vlist-identity.js';
import { constantRows, placeAt } from './vlist-layout.js';
import { closePreview, endPreviewPress, followPreview } from './vlist-keymap.js';
import {
  cellCountReport,
  finishReorderAnimations,
  followViewport,
  placeHosts,
  renderWindow,
  slideReorderedRows,
} from './vlist-rows.js';
import {
  followGrowth,
  followRowHeight,
  mountRowHeight,
  remeasureRowHeight,
  setRowHeight,
} from './vlist-row-height.js';
import { mountVirtualListScaffold } from './vlist-scaffold.js';
import { createScrollPosition } from './vlist-scroll.js';
import {
  mountSelectionColumn,
  SELECTION_COLUMN,
  selectionColumnReport,
} from './vlist-selection-column.js';
import {
  clampCursor,
  clearSelection,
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
} from './vlist-selection.js';
import type { EditingCell, VListState } from './vlist-state.js';
import type { VirtualList, VirtualListOptions } from './vlist-types.js';

export type {
  CellEditor,
  Column,
  EditCommit,
  VirtualList,
  VirtualListKeymap,
  VirtualListOptions,
  VirtualListSelection,
  VirtualListSnapshot,
} from './vlist-types.js';

/**
 * True iff `next` holds exactly the same row identities as `prev` (same positions count, same
 * id multiset) but in a different order: a genuine re-rank, as opposed to an add/remove (the id
 * set differs) or a plain field edit (no id moved). Patch-only: `pos` never changes window bounds.
 */
function isReorderPatch<Row>(
  prev: ReadonlyArray<Row | null>,
  next: ReadonlyArray<Row | null>,
  rowId: (row: Row) => string
): boolean {
  if (prev.length !== next.length || prev.length === 0) return false;
  const prevIds = prev.map((r) => (r ? rowId(r) : null));
  const nextIds = next.map((r) => (r ? rowId(r) : null));
  if (prevIds.every((id, i) => id === nextIds[i])) return false;
  const sortedPrev = prevIds.filter((id): id is string => id !== null).sort();
  const sortedNext = nextIds.filter((id): id is string => id !== null).sort();
  if (sortedPrev.length !== sortedNext.length) return false;
  return sortedPrev.every((id, i) => id === sortedNext[i]);
}

/**
 * True when a patch put a different row identity at any rank it changed (a re-rank, an insert, a
 * delete or a tombstone), false for a pure field edit. Only `changes` is read, so this costs O(k) for
 * k changes, independent of the window size. `next` is the window after the patch, which never moves its start, so
 * a later change to the same rank is already folded in.
 */
function patchMovesRows<Row>(
  prev: ReadonlyArray<Row | null>,
  next: ReadonlyArray<Row | null>,
  start: number,
  changes: ReadonlyArray<{ readonly pos: number }>,
  rowId: (row: Row) => string
): boolean {
  for (const { pos } of changes) {
    const i = pos - start;
    if (i < 0 || i >= next.length) continue; // dropped by `applyDeltaToWindow`
    const before = prev[i] ?? null;
    const after = next[i] ?? null;
    if ((before === null ? null : rowId(before)) !== (after === null ? null : rowId(after))) {
      return true;
    }
  }
  return false;
}

/**
 * Per-instance sequence for row DOM ids, the same module-counter idiom this package uses for other
 * generated ids (`comboboxSeq`, `commandSeq`, `menuSeq`, …).
 */
let vlistSeq = 0;

/** Builds the recycled, keyed, virtualized row pool described in {@link VirtualListOptions} and
 * returns the {@link VirtualList} handle a host drives it through. */
export function createVirtualList<Row>(options: VirtualListOptions<Row>): VirtualList<Row> {
  return createList(options).list;
}

/** {@link createVirtualList} with the list's state, which `createTable` adds its headers to. Not part of
 * the package's interface. */
export function createList<Row>(options: VirtualListOptions<Row>): {
  readonly list: VirtualList<Row>;
  readonly state: VListState<Row>;
} {
  const { container, keymap } = options;

  // Row ids are namespaced per instance, not only per position within this list. With a bare
  // `row-${pos}` (`pos` is the rank within this list), two lists on one page would both emit
  // `row-0`, `row-1`, …, and every id-based resolution (`getElementById`, and the
  // `aria-activedescendant` written by `announce`) would land on whichever came first in document
  // order, i.e. possibly the other grid. A screen reader follows the id, not the DOM subtree, so a
  // user moving the cursor in the second grid would be told about a row in the first. Within one
  // list, at most one element carries a given row id (see the pool-host shedding block in
  // vlist-rows.ts). axe's `duplicate-id` rule is deprecated and `duplicate-id-aria` does not catch
  // this, so do not rely on an axe pass to detect a regression.
  //
  // `aria-activedescendant` is derived from the same helper as `host.id` so the two cannot drift
  // apart.
  const rowIdPrefix = `sb-vlist-${(vlistSeq += 1)}`;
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
        code: VLIST_RANK_IDENTITY.code,
        message:
          'createVirtualList: onSelectionChange/onEditCommit given without rowId — selection and edits are rank-based and can land on a different row after a reorder. ' +
          `Fix: pass rowId: (row) => row.id. See: ${VLIST_RANK_IDENTITY.url}.`,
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
  const columns = hasSelectionColumn ? [SELECTION_COLUMN, ...options.columns] : options.columns;
  const scaffold = mountVirtualListScaffold(container, columns, selectable, options.label);
  const { restore } = options;
  const activeColumn = restore?.activeColumn ?? null;
  const s: VListState<Row> = {
    options,
    container,
    columns,
    columnEdges: undefined,
    columnView: signal(everyColumn(columns.length)),
    header: scaffold.header,
    headerRow: null,
    // The height and the rows' layout are set by `mountRowHeight` below.
    headerHeight: 0,
    layout: constantRows(0),
    rowsMeasured: false,
    keptRows: -Infinity,
    scroll: createScrollPosition(
      container,
      scaffold.spacer,
      () => s.headerHeight,
      () => {
        finishReorderAnimations(s); // a slide moves between places of the old shift
        placeHosts(s);
      }
    ),
    restoresScroll: restore?.place ?? null,
    overscan: options.overscan ?? 8,
    layer: scaffold.layer,
    live: scaffold.live,
    rowDomId: (pos) => `${rowIdPrefix}-row-${pos}`,
    rowIdPrefix: `${rowIdPrefix}-row-`,
    namesCursor: restore?.namesCursor ?? false,
    namedRow: null,
    windowStart: 0,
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
    reorderAnimations: [],
    disposers: [],
    lastWindow: null,
    selectable,
    keepsSelection: hasSelectionColumn || (selectable && keymap?.keepSelection === true),
    selectionColumn: null,
    preview: null,
    previewPress: null,
  };
  mountRowHeight(s);
  if (hasSelectionColumn) s.selectionColumn = mountSelectionColumn(s);

  const onScroll = (): void => {
    if (!followRowHeight(s)) followViewport(s);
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
    snapshot: () => ({
      activeColumn: s.activeColumn.peek(),
      anchor: s.anchor,
      cursor: s.selected.peek(),
      cursorSelects: s.cursorSelects.peek(),
      namesCursor: s.namesCursor,
      // A container that left the document has dropped its own.
      place: placeAt(s.layout, container.isConnected ? s.scroll.now() : s.scroll.offset),
      selection: s.selection.peek(),
    }),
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
    destroy() {
      finishReorderAnimations(s);
      s.growth?.destroy();
      s.scroll.destroy();
      for (const dispose of s.disposers) dispose();
      container.removeEventListener('scroll', onScroll);
      container.removeEventListener('keydown', onKeydown);
      container.removeEventListener('focus', onFocus);
      container.removeEventListener('keyup', onPreviewEnd);
      container.removeEventListener('blur', onPreviewEnd);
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
function applyDelta<Row>(s: VListState<Row>, delta: ProjectionDelta<Row>): void {
  // The window as it was before this delta, whenever `rowId` opts into identity tracking: the
  // re-rank slide, the cursor/editor remap and the selection tracking read it.
  // `applyDeltaToWindow` always returns a fresh `rows` array and never mutates the one it is given,
  // so holding the reference is a snapshot. Non-opted-in callers pay nothing.
  const prevRows = s.options.rowId ? s.rows : null;
  const prevStart = s.windowStart;
  const prevCount = s.count;
  const prevLayout = s.layout;
  const prevShift = s.scroll.shift;
  // Shared window arithmetic: the same reducer `coalesce.ts` uses to fold a burst of deltas after a
  // reset, so the two cannot drift apart. Do not inline a second copy of this logic here.
  const next = applyDeltaToWindow({ count: s.count, rows: s.rows, start: s.windowStart }, delta);
  s.windowStart = next.start;
  s.rows = next.rows as (Row | null)[];
  s.count = next.count;
  const rowId = s.options.rowId;
  // A patch that keeps every changed rank's row identity (a field edit) leaves every id at its rank:
  // nothing was re-ranked, and the cursor, anchor and editor stay where they are. Checking that
  // costs O(changes); the work it skips builds maps over the whole window.
  const movesRows =
    prevRows !== null &&
    rowId !== undefined &&
    (delta.type !== 'patch' ||
      patchMovesRows(prevRows, s.rows, s.windowStart, delta.changes, rowId));
  const reranked = movesRows && delta.type === 'patch' && isReorderPatch(prevRows, s.rows, rowId);
  // A slide is keyed to its host's layout slot: a newer re-rank replaces it, and once the window
  // moves that slot shows another rank. Any other delta leaves running slides alone.
  if (reranked || s.windowStart !== prevStart) finishReorderAnimations(s);
  // Re-key cursor/anchor/editor and carry the selection before rendering, so the row effects paint
  // the remapped `aria-selected`/cursor state, then fire the `onSelectionChange` seam once if the
  // selection or what it reports changed. The selection also depends on the result size (a window
  // that now holds the whole result drops the selected ids it lacks), so a field edit skips it only
  // when the count is unchanged too.
  if (prevRows && movesRows && delta.type !== 'count') {
    remapCursorByIdentity(s, prevRows, prevStart);
    remapEditingByIdentity(s, prevRows, prevStart);
  }
  // Not while a restored list still waits for its first rows.
  if (s.count > 0 || prevCount > 0) clampCursor(s);
  if (
    prevRows &&
    (movesRows || s.count !== prevCount) &&
    trackSelectionByIdentity(s, prevRows, prevStart, prevCount)
  ) {
    emitSelection(s);
  }
  if (s.growth && (movesRows || s.count !== prevCount)) followGrowth(s, prevRows ?? [], prevStart);
  // Also closes the editor if its row is no longer rendered (see vlist-rows.ts `renderRows`).
  renderWindow(s);
  // The re-rank is already committed; the slide only animates it, so input is never held back.
  if (reranked && !prefersReducedMotion()) {
    slideReorderedRows(s, prevRows, prevLayout, prevShift, rowId);
  }
  followPreview(s);
  s.selectionColumn?.sync();
  s.headerRow?.refresh();
}
