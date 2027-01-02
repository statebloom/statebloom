// The public types of `createVirtualList`, kept apart from `virtual-list.ts` (which re-exports every
// one) so the `virtual-list-*` implementation modules can use them without an import cycle.
import type { ProjectionDelta } from '@statebloom/boundaries';
import type { GridMessages } from './messages.js';
import type { ItemMoveDetail } from './reorder-window.js';
import type { SelectionModel } from './virtual-list-identity.js';
import type { RowPlace } from './virtual-list-layout.js';

/**
 * Inline editor for an enumerated cell (e.g. status/commitment). When a column carries one,
 * its cell becomes keyboard-editable: once Left/Right made it the focused row's active cell, F2 or
 * Enter swaps the read view for a `<select>` seeded from `value`. In a cell that also renders a
 * control of its own, Enter goes to that control and F2 opens the editor. A double-click on the
 * cell, or a touch tap on the active cell, opens the editor too.
 * Committing fires `VirtualListOptions.onEditCommit`; the host maps that to a write-path intent.
 */
export interface CellEditor<Row> {
  /** Enumerated options offered by the inline `<select>`. */
  options: ReadonlyArray<{ label: string; value: string }>;
  /** Current value of the field for a row (the select's initial value). */
  value: (row: Row) => string;
}

/** One rendered column: its stable key, optional header text/cell content, and optional inline editor. */
export interface VirtualListColumn<Row> {
  /**
   * Cell content for a row (string, number, DOM node or lit-html result). Keep one DOM node per row
   * and column, for example in a `Map` by row id: a new one per call replaces what the user is in. A control in it (a button, link or
   * field, or a custom element that is one) is not a Tab stop: the grid sets `tabindex="-1"` on it
   * until focus is in its cell. Enter or F2 on the active cell goes to its first control, and Escape
   * comes back. A control rendered with `tabindex="-1"` is left out of this.
   */
  cell: (row: Row) => unknown;
  /**
   * Optional inline editor; when present the cell advertises `aria-readonly="false"`, and F2 or Enter
   * on the active cell, a double-click, or a tap on the active cell opens the editor.
   */
  edit?: CellEditor<Row>;
  /**
   * Optional visible column label. Rendered as this column's `role="columnheader"` cell text;
   * omitted columns render an empty header cell (the header row is always present, see
   * `createVirtualList`'s DOM scaffold; this only controls its text content).
   */
  header?: string;
  /** Stable column key (also the gridcell class suffix). */
  key: string;
  /**
   * Keeps the column in view at the start edge of a grid that scrolls sideways, for the column that names the
   * row. Declare pinned columns before the others: one after a column that is not pinned scrolls with the rest,
   * and a development build says so (SB413). The checkboxes of `selectionColumn` stay with them. While they
   * together take more than half of the width of the grid, none is pinned. The cells that pass under them are
   * covered by a background of `--sb-surface`, or of the system color `Canvas` without that token: set the
   * token on rows that have another background.
   */
  pinned?: boolean;
}

/** A committed inline edit, handed to the host so it can shape a write-path intent. */
export interface EditCommit<Row> {
  columnKey: string;
  rank: number;
  row: Row;
  value: string;
}

/**
 * Opt-in changes to the grid's key map (`VirtualListOptions.keymap`). Every field is optional, and a
 * key none of them names keeps its built-in action.
 *
 * A key is named by its `KeyboardEvent.key`, with `Space` for the space bar and an optional `Shift+`
 * prefix: `'x'`, `'Shift+Space'`. Letter case is ignored. Ctrl, Cmd and Alt chords cannot be named.
 */
export interface VirtualListKeymap<Row> {
  /**
   * When true, moving the cursor (a bare move key, a press on a row, `selectIndex`,
   * `moveSelection`) leaves the multi-selection as it is, and the cursor row does not count as
   * selected until it is toggled. Default false: a move collapses the selection onto the cursor row.
   */
  keepSelection?: boolean;
  /**
   * A key that previews the cursor row. A tap opens the preview and the next tap closes it. Holding
   * the key shows it until release, or until the grid loses focus. Auto-repeat does not toggle it.
   */
  preview?: {
    key: string;
    /**
     * Fired with `open` true when the preview opens, and again whenever it should show something
     * else: the cursor moved, or a delta changed the row's rank or data, delivered a row that was
     * null, or put another row under the cursor. Fired once with `open` false when it closes, which
     * a delta that leaves no row at the cursor also does. Not fired by `dispose()`.
     */
    onPreview: (rank: number, row: Row | null, open: boolean) => void;
  };
  /**
   * The keys that toggle the cursor row's selection, in place of Space. Ctrl/Cmd+Space still
   * toggles too. Default: Space, unless it is the preview key.
   */
  toggleSelection?: readonly string[];
}

/**
 * A multi-selection by row id: the selected ids, or every row of the result except the ids in
 * `except` and the ranks in `pending`. The shape `onSelectionChange` reports as `all ?? ids`. After a
 * select-all that is the whole selection. Otherwise the selected ranks that have no row yet are not in
 * it: to keep them, add their ids from your own data (see `pending` there).
 */
export type VirtualListSelection =
  | readonly string[]
  | { readonly except: readonly string[]; readonly pending?: readonly SelectedRange[] };

/** Ranks next to each other: from `start` up to, and not including, `end`. */
export interface SelectedRange {
  readonly end: number;
  readonly start: number;
}

/**
 * The cursor, active cell, selection and scroll position of a list, taken with `VirtualList.snapshot()` for the
 * `restore` option of the list that replaces it. Treat it as opaque: only hand it back.
 */
export interface VirtualListSnapshot {
  readonly activeColumn: string | null;
  readonly anchor: number;
  readonly cursor: number;
  readonly cursorSelects: boolean;
  readonly namesCursor: boolean;
  /** Null at the start, above which there is only the header. */
  readonly place: RowPlace | null;
  readonly selection: SelectionModel;
}

/** Configuration accepted by {@link createVirtualList}: the columns to render, the row height/keying
 * strategy, and the callbacks it fires for activation, selection, editing, and windowing. */
export interface VirtualListOptions<Row> {
  /**
   * Formats the live-region string announced on cursor move. Receives the 0-based rank and
   * the full result count. Default: the `row` message of the message catalog, "Row 3 of 120".
   */
  announce?: (rank: number, count: number) => string;
  columns: ReadonlyArray<VirtualListColumn<Row>>;
  /** Scroll viewport; the list builds its spacer/layer inside it. */
  container: HTMLElement;
  /**
   * Opt-in key bindings: a row preview key, selection-toggle keys, a selection that survives cursor
   * moves. With a keymap the grid also takes no key from another element inside the container, or
   * during IME composition.
   */
  keymap?: VirtualListKeymap<Row>;
  /**
   * Accessible name of the grid, written as `aria-label` on the container. A grid needs a name:
   * pass this, or set `aria-label` or `aria-labelledby` on the container yourself. Read once; on a
   * locale switch, set `aria-label` on the container again.
   */
  label?: string;
  /** Overrides the built-in text of the list. `announce` wins over `row`. */
  messages?: Partial<GridMessages> | undefined;
  /**
   * Lets the user select several rows, with Space, Shift, Ctrl/Cmd and Ctrl/Cmd+A. Default false: the
   * grid sets no `aria-multiselectable`, leaves those keys and modifier clicks alone, and only the
   * cursor row is marked as selected.
   */
  multiselectable?: boolean;
  /** Fired when the roving selection moves (arrows, pointer); the host tracks the cursor. */
  onCursorChange?: (rank: number, row: Row | null) => void;
  /**
   * Fired when an inline cell edit is committed to a new value: with Enter, when the editor loses
   * focus, or when the user scrolls its row out of the rendered rows. The host maps it to a write-path
   * intent; this primitive never touches a store or worker directly. Not fired when the value is
   * unchanged, on cancel, or when a delta takes the row away.
   */
  onEditCommit?: (commit: EditCommit<Row>) => void;
  /**
   * The user moved a row ({@link VirtualListOptions.reorderColumn}). Apply the rows in the new order, now or
   * later. Return `false`, throw or reject to refuse the move: the row goes back and the user is told. A promise
   * that resolves does not end the move; the new order does.
   */
  onItemMove?: (move: ItemMoveDetail) => Promise<void> | boolean | void;
  /**
   * Fired when a row is activated (Enter while the row itself, or a cell with no control and no
   * editor, has focus; or a pointer press); the host opens its detail. A press activates on
   * `pointerup`. A mouse press must be released over the row it went down on. A touch or pen tap
   * must move at most 10 CSS px with no scroll of the list: a pan never activates. A press does
   * nothing when a delta moved its row away, or took its data, before the release.
   */
  onRowActivate?: (rank: number, row: Row | null) => void;
  /**
   * Fired when the multi-selection changes (toggle/range/select-all/clear, or a delta that moves,
   * removes or reveals a selected row). This is the seam a bulk-action overlay consumes. The
   * rows the list knows are reported one by one, and the selected ranks it has no row for as ranges in
   * `pending`, sorted ascending: a range over a million rows that are not loaded is one entry. `rows`
   * holds the data of the selected rows in the current window, and never null. `ranks` are sorted
   * ascending.
   *
   * With `rowId`, the selection is `ids` and `pending`: `ids` names every selected row whose
   * id is known, because it was loaded or `setSelection()` named it, in rank order where the rank is
   * known, then the rest.
   * `ranks[i]` is the rank of `ids[i]`, for the rows whose position is known (the rank their row holds
   * in the current window, or the rank it was last observed at while no delta since has shown rows
   * shifting or another row at that rank). So a selected row out of view stays in `ids` even when
   * `ranks` can no longer place it. `pending` holds the ranks picked before their row was delivered.
   * A delta that delivers the row moves its rank from `pending` to `ids`, `ranks` and `rows`, and the
   * callback fires. `ids.length` plus the length of each range is the number of selected rows.
   *
   * After `selectAll()` with `rowId`, every row of the result is selected, including
   * rows that join it later, until the next selection gesture; the user's deselections are the
   * exceptions. The selection is then reported as that flag and never as a list of ids: `all` is
   * `{ except, pending }`, the rows deselected since the select-all. `all.except` holds their ids, and
   * `all.pending` the ranks deselected before their row was delivered, as ranges. A delta that delivers
   * such a row moves its rank to `all.except`, so no rank is in both, and the callback fires. `ids`
   * does not name the selection: like `ranks`/`rows`, it covers only the selected rows of the
   * current window. A host that acts on the selection resolves "every row of the result except
   * these" against its own data, since no list of ids handed over here could cover rows never
   * loaded. The callback fires when that selection changes (select-all, a deselection or
   * reselection, an excepted row loading, moving or leaving the result), and stays silent when the
   * window moves over other rows. The parameter `pending` always means selected ranks. It is empty
   * here, since `all` covers them. `all` is undefined outside select-all.
   *
   * `ids` and `all` are undefined when `rowId` is not provided: the selection is then `ranks` and
   * `pending`, also after `selectAll()`, where a deselected rank is in neither. `ranks[i]` is the rank of `rows[i]`, a selected row of the
   * current window, and `pending` holds every other selected rank, also of a row that was loaded
   * before. The callback fires for a gesture, and for a delta that makes the result too short for a
   * selected rank. It stays silent when a delta only loads rows or moves the window, so `ranks` and
   * `pending` are split as they were when it fired.
   */
  onSelectionChange?: (
    ranks: number[],
    rows: Row[],
    ids: string[] | undefined,
    all:
      | { readonly except: readonly string[]; readonly pending: readonly SelectedRange[] }
      | undefined,
    pending: SelectedRange[]
  ) => void;
  /**
   * Fired when the visible window changes (scroll, cursor move, or a container resize) so a source
   * can refill it. `[start, end)` spans the viewport and may run past the result's last row: the
   * source answers it with the rows that exist, and keeps answering it as the result grows. Not
   * fired again for the range it last reported. Optional: a host may instead `apply()` its whole
   * result once, and the list renders only the viewport's rows of it, re-slicing on scroll and on
   * resize.
   */
  onWindowChange?: (start: number, end: number) => void;
  overscan?: number;
  /**
   * Adds a column of handles, by which the user drags a row or opens a menu that moves it. Alt with the up or
   * down arrow moves the cursor row. The list reports a move with {@link VirtualListOptions.onItemMove} and
   * changes no order itself. Needs `enableReorderableRows()` from `@statebloom/view/reorderable-rows` and a
   * {@link VirtualListOptions.rowId}; without one of these there is no column, and a development build says so
   * (SB416). Pass {@link VirtualListOptions.rowLabel} to name the handles. The column is the first where the
   * main pointer is a mouse, and the last on a touch screen. Its cells have the class `sb-reorder`, and the widths
   * of `columns` leave it out. Default false.
   */
  reorderColumn?: boolean;
  /**
   * Start with the cursor, active cell, selection and scroll position of an earlier list, from its
   * `snapshot()`: for a list that has to be created again, because its columns changed or its container
   * left the page. It scrolls when the first rows are applied.
   * Nothing is announced and no callback fires. Apply the same rows to it first; an active cell
   * whose column is gone falls back to its row.
   */
  restore?: VirtualListSnapshot;
  /**
   * Test seam: derive arbitrary attributes (e.g. `data-task-id` / `data-task-title`) from a row.
   * Each returned entry with a defined value is set on the row host element; entries whose value
   * is undefined (and any key no longer returned when a pooled host is reused for another row)
   * are removed so attributes never leak across rows. Generic across tasks. An `on*` attribute is
   * refused as `render()` refuses one (SB209).
   */
  rowAttrs?: (row: Row) => Record<string, string | undefined>;
  /**
   * The height of every row and of the header row: a number of CSS pixels, or a CSS length such as
   * `'2.25rem'` or `'calc(1lh + 0.75rem)'`. A length follows the font: `lh` is one line of the grid's
   * text and `rem` the root font size, so with `calc(1lh + 0.75rem)` a line is never cut in its height,
   * whatever the reader's text size and spacing. The list measures it on the header row, rounds it up to
   * a whole pixel, and lays its rows out again in place when it changes. Choose a number when the content
   * has a size in pixels of its own. A percentage or a keyword is no length, and a height has to be above
   * zero (SB410).
   *
   * `'auto'` lets the text of the cells and headers wrap, and each row be as high as its content, for a
   * grid where the full text matters. It needs `enableGrowingRows()` from `@statebloom/view/growing-rows`,
   * a {@link VirtualListOptions.rowId}, and at most 1,000,000 rows. Without one of these the rows are
   * `calc(1lh + 0.75rem)` high, and a development build says so (SB411).
   */
  rowHeight: number | string;
  /**
   * Stable row identity (e.g. a task id), opt-in. Governs three
   * identity-aware behaviors, all no-ops when omitted:
   *  1. Re-rank slide: a delta that puts the rows on the screen in another order (e.g. an
   *     urgency-driven re-rank) commits at once, then each moved row host slides from its old slot
   *     to its new one with a Web Animations transform (gated on `Element.animate` + `prefers-
   *     reduced-motion`). Nothing slides when rows came or went (an insert, a removal, a filter), when
   *     the window starts at another rank, or when most of the rows on the screen are other ones. The
   *     hosts stay live and hit-testable throughout, so a click on a row
   *     that is still moving activates that row (a View Transition would take every click until
   *     it ended).
   *  2. Selection identity: the multi-selection is keyed by row id, and the roving
   *     cursor and range anchor are re-keyed to row identity across every position-changing delta,
   *     so a live reorder/insert/delete never silently retargets them. For a selected row outside
   *     the window: it stays selected through any insert, delete or re-rank, and is marked
   *     `aria-selected` again, as itself, when it scrolls back in; it leaves the selection only
   *     when a delta delivers the whole result (a window from rank 0 holding a row at every rank)
   *     without it; its rank is reported only while known (see `onSelectionChange`). A selected
   *     row that leaves the result is dropped and `onSelectionChange` re-fires once; when that
   *     empties the selection, no row is marked `aria-selected` until the next selection gesture.
   *  3. Inline-edit identity: an open editor's rank is re-derived from the row identity it
   *     was opened on, so a live re-rank makes the editor follow its row, keeping any value the user
   *     picked but has not committed yet, rather than silently adopting whatever row now sits
   *     at the old rank; if that row leaves the window the editor closes instead of guessing.
   * Without this option no slide is attempted, and selection/cursor/anchor/editing stay purely
   * rank-based: they stay where a user gesture put them and never track content across a reorder. A
   * delta changes them only when the result gets too short to have the rank: the cursor and the anchor
   * then go to the last row, and a selected rank leaves the selection.
   */
  rowId?: (row: Row) => string;
  /**
   * What the user calls a row, such as its title: the name of its checkbox in the
   * {@link VirtualListOptions.selectionColumn} and of its handle in the
   * {@link VirtualListOptions.reorderColumn}. Without it a box is named by the number of its row, and
   * a development build says so (SB409).
   */
  rowLabel?: (row: Row) => string;
  /**
   * Test seam: derive a `data-testid` attribute value from a row. When provided and the function
   * returns a non-undefined string, the row host element receives `data-testid="<value>"`. When
   * the row is hidden or the function returns undefined, the attribute is removed. Generic across
   * tasks.
   */
  rowTestId?: (row: Row) => string | undefined;
  /**
   * Puts a column of native checkboxes before the others, so that several rows can be selected by
   * touch, and with a mouse without a modifier key. The box in the header selects or clears every row
   * of the result. Needs {@link VirtualListOptions.multiselectable} (without it there is no column, and
   * a development build says so, SB409), and implies {@link VirtualListKeymap.keepSelection}. Pass
   * {@link VirtualListOptions.rowLabel} to name the boxes. The column has a width of its own, which the
   * widths of `columns` leave out. Its cells have the class `sb-selection`. Default false.
   */
  selectionColumn?: boolean;
  /**
   * Explicit viewport height for environments where clientHeight is 0 (headless tests). When set,
   * the list uses it as is and does not follow the container's size. When omitted, the list reads
   * the container's `clientHeight` and re-slices when a `ResizeObserver` reports a height change;
   * while that height is 0 (hidden or not laid out), it renders a bounded fallback window of 20
   * rows plus overscan.
   */
  viewportHeight?: number;
}

/** The handle {@link createVirtualList} returns: apply a {@link ProjectionDelta}, drive selection/
 * editing programmatically, and `dispose()` to unmount and restore the caller's container. */
export interface VirtualList<Row> {
  apply(delta: ProjectionDelta<Row>): void;
  /**
   * Begin editing a cell of the focused row: the editable column `columnKey`, else the active cell
   * (the one Left/Right moved to), else the row's first editable column that is shown. A no-op when
   * that column is not editable or is hidden with CSS, or the row is not rendered.
   */
  beginEdit(columnKey?: string): void;
  /** Cancel the active inline edit without committing; returns focus to the grid. */
  cancelEdit(): void;
  /** Clear the multi-selection set (roving cursor is unaffected). */
  clearSelection(): void;
  /**
   * Close the preview the `keymap`'s preview key opened, firing `onPreview` with `open` false. Call
   * it when the host dismisses its preview without that key, so the next tap opens it again. A
   * no-op when none is open.
   */
  closePreview(): void;
  dispose(): void;
  /** The cell currently in edit mode, or null. */
  readonly editing: { columnKey: string; rank: number } | null;
  /** Move the roving cursor by `delta` and range-extend the selection from the anchor. */
  extendSelection(delta: number): void;
  moveSelection(delta: number): void;
  /**
   * Select every row of the result: held as a flag plus the rows deselected since, so its
   * cost does not grow with the result. Rows that join the result later are selected too.
   */
  selectAll(): void;
  readonly selectedRank: number;
  /**
   * The multi-selection as ranks, sorted ascending: with `rowId`, the selected rows whose position
   * is known and the ranks that have no row yet. After `selectAll()`, every rank of the result except
   * the deselected rows' known ranks. Each read builds an array with an entry for every one of them: a
   * million after a select-all of a million rows, loaded or not. `onSelectionChange` reports the same
   * selection at the cost of the loaded rows.
   */
  readonly selectedRanks: number[];
  selectIndex(rank: number): void;
  /** Replace the selection set with the inclusive band between the anchor and `rank`. */
  selectRange(rank: number): void;
  /**
   * Change {@link VirtualListOptions.rowHeight}. The rows stay as they are, with their focus and an open
   * editor, and the row at the top stays there, scrolled by the same share of its height.
   */
  setRowHeight(rowHeight: number | string): void;
  /**
   * Replace the multi-selection with the rows of these ids, loaded or not, or with every row but
   * some. For a host that owns the selection: the cursor does not move, nothing is announced and
   * `onSelectionChange` does not fire. A no-op when that is the selection already. The ranks in
   * `pending` are those of the result as it is now, and one past its end is dropped. Needs `rowId`.
   */
  setSelection(selection: VirtualListSelection): void;
  /** The cursor, active cell, selection and scroll position, for the `restore` option of the list replacing this one. */
  snapshot(): VirtualListSnapshot;
  /** Toggle `rank` (default: the cursor) in/out of the selection set; (re)anchors at `rank`. */
  toggleSelection(rank?: number): void;
}
