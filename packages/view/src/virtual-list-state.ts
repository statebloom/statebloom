// The per-instance state one `createVirtualList` call shares across its `virtual-list-*` modules. Every
// module function takes this object first.
import { type CatalogSource, type GridMessages, messageSource } from './messages.js';
import { type Dispose, type Signal, untrack } from './signals.js';
import {
  computeScrollAdjustment,
  computeVisibleRange,
  type RowModel,
  type VisibleRange,
} from './virtual-list-layout.js';
import type { ColumnEdges, ColumnView } from './virtual-list-columns.js';
import type { HeaderRow } from './virtual-list-header.js';
import type { RowGrowth } from './virtual-list-row-height.js';
import type { RowReorder } from './virtual-list-reorder.js';
import type { ScrollPosition } from './virtual-list-scroll.js';
import type { SelectionModel } from './virtual-list-identity.js';
import type { SelectionColumn } from './virtual-list-selection-column.js';
import { columnOf } from './virtual-list-shown.js';
import type {
  VirtualListColumn,
  VirtualListOptions,
  VirtualListSnapshot,
} from './virtual-list-types.js';
import type { WindowState } from './window-state.js';

/** One recycled row host and the signals its render effect reads. */
export interface PoolEntry<Row> {
  data: Signal<Row | null>;
  host: HTMLElement;
  pos: Signal<number>;
}

/** The cell under inline edit. */
export interface EditingCell {
  columnKey: string;
  rank: number;
}

/** The row an open preview shows, as `onPreview` was last told. */
export interface PreviewedRow<Row> {
  readonly rank: number;
  readonly row: Row | null;
}

/** The preview key, while it is down. */
export interface PreviewPress {
  readonly at: number;
  readonly code: string;
  /** Its release closes the preview however short the press: it repeated, or one was already open. */
  held: boolean;
}

export interface VirtualListState<Row> {
  /**
   * The key of the cursor row's active cell, or null while the row itself has focus. Left/Right move
   * it over the columns, and back from the first column returns to the row.
   */
  readonly activeColumn: Signal<string | null>;
  /** Range pivot for shift-extend / selectRange. */
  anchor: number;
  /** What the hosts were last bound to: a range of ranks and the `rows` it was cut from. Null before the
   * first. */
  bound: (VisibleRange & { readonly rows: VirtualListState<Row>['rows'] }) | null;
  /** Watches the rendered cells for controls to keep out of the Tab order (virtual-list-cells.ts). */
  readonly cellObserver: MutationObserver;
  /** Where the columns are: null while they fit the grid, undefined until they are first measured. */
  columnEdges: ColumnEdges | null | undefined;
  /** All columns: those of the options and the list's own. Another array when the handles change sides. */
  columns: ReadonlyArray<VirtualListColumn<Row>>;
  /** The columns every row renders (virtual-list-columns.ts). */
  readonly columnView: Signal<ColumnView>;
  readonly container: HTMLElement;
  count: number;
  /**
   * Whether an empty explicit selection lets `aria-selected` fall back to the roving cursor (the
   * single-select parity rule in virtual-list-rows.ts). False only after a delta removed every member of a
   * non-empty explicit selection (the cursor then sits on a neighbour the user never picked), until
   * the next selection gesture. Not read when {@link keepsSelection} is set.
   */
  readonly cursorSelects: Signal<boolean>;
  readonly disposers: Dispose[];
  /**
   * The open editor's uncommitted value carried across an identity remap: moving the edit to
   * its row's new rank re-creates the `<select>` on another host, which would otherwise re-seed it
   * from the row and lose the user's choice. Null when nothing is carried; cleared with the edit.
   */
  editDraft: string | null;
  /** The cell under inline edit, or null. A signal so the owning row's effect re-renders the
   * read view into a <select> editor (and back) without disturbing any other row. */
  readonly editing: Signal<EditingCell | null>;
  /** The cell whose own control has focus, or null (virtual-list-cells.ts). Not the open editor's cell. */
  entered: HTMLElement | null;
  /** What measures the rows, or null while they have one height (growing-rows.ts). */
  growth: RowGrowth | null;
  /** The header row. */
  readonly header: HTMLElement;
  /** The height of the header, below which the rows begin. */
  headerHeight: number;
  /** The headers that can be operated, or null while there is none (virtual-list-header.ts). */
  headerRow: HeaderRow | null;
  /** Whether the header stays in view. One that would take more than half of the grid scrolls away above the
   * first row (see {@link stickHeader}). */
  headerSticks: boolean;
  /**
   * `VirtualListKeymap.keepSelection` of a selectable grid, or a selection column: a cursor move leaves the selection as it
   * is, and the cursor row never counts as selected by itself.
   */
  readonly keepsSelection: boolean;
  /**
   * The least number of rows below the header to render, or `-Infinity`. Set when the row height
   * changes while a cell has focus or an open editor: taller rows can push that row out of view, and it
   * must stay. It ends with the focus or the editor.
   */
  keptRows: number;
  /** The last range `onWindowChange` was told, null before the first (see `emitWindow`). */
  lastWindow: VisibleRange | null;
  /** The recycled data-row pool's parent. */
  readonly layer: HTMLElement;
  /** Where the rows are. Replaced as a whole when their height changes (virtual-list-row-height.ts). */
  layout: RowModel;
  /** The row in the user's hand, whose host is not in the pool (reorderable-rows.ts); else null. */
  lifted: PoolEntry<Row> | null;
  /** The visually-hidden `aria-live` announcer (a sibling of the grid). */
  readonly live: HTMLElement;
  /** The host of the row that has focus as a whole, which {@link nameRow} gave a name; else null. */
  namedRow: HTMLElement | null;
  /**
   * Whether `aria-activedescendant` should name the cursor: true from the first time the list had
   * something to name. The attribute itself is absent while the cursor row is not rendered.
   */
  namesCursor: boolean;
  readonly options: VirtualListOptions<Row>;
  readonly overscan: number;
  /** How many columns, from the first, stick to the start edge when there is room (virtual-list-columns.ts). */
  pinnable: number;
  readonly pool: PoolEntry<Row>[];
  /** What the open preview shows, or null while none is open (see virtual-list-keymap.ts). */
  preview: PreviewedRow<Row> | null;
  previewPress: PreviewPress | null;
  /** The window as the deltas made it. A count below it leaves its rows here, so that a count that comes back
   * shows them, as it does when both arrive as one coalesced delta. */
  received: WindowState<Row>;
  /** What lets the user move rows, or null while nothing does (reorderable-rows.ts). */
  reorder: RowReorder<Row> | null;
  /**
   * The row slides the last re-rank started. Each is keyed to its host's layout slot,
   * so it is finished early when a newer re-rank replaces it, when the window moves, and on dispose.
   */
  reorderAnimations: Animation[];
  /** The scroll position of the list this one replaces, until there are rows to scroll. */
  restoresScroll: VirtualListSnapshot['place'] | null;
  /** The per-instance row DOM id, also what `aria-activedescendant` names. */
  readonly rowDomId: (pos: number) => string;
  /** What every row and cell id of this list starts with. */
  readonly rowIdPrefix: string;
  /** The loaded rows within the result: those of {@link received} up to {@link count}. */
  rows: ReadonlyArray<Row | null>;
  /** Whether the header row carries a CSS length that every row's height is measured from. */
  rowsMeasured: boolean;
  /** How far the rows are scrolled, and where they are drawn for it (virtual-list-scroll.ts). */
  readonly scroll: ScrollPosition;
  /** `VirtualListOptions.multiselectable`: without it the grid takes no selection gesture. */
  readonly selectable: boolean;
  /** Roving cursor (focus): `aria-activedescendant`. */
  readonly selected: Signal<number>;
  /**
   * Explicit multi-selection: `aria-selected` (see {@link SelectionModel}). With `rowId` it is keyed
   * by row id, so a live re-rank/insert/delete never retargets it, in or out of the window;
   * an id leaves it only when a delta shows its row left the result. Without `rowId` it is keyed by
   * rank, and the ranks move only under explicit user gestures.
   */
  readonly selection: Signal<SelectionModel>;
  /** The checkboxes, or null in a grid without them (virtual-list-selection-column.ts). */
  selectionColumn: SelectionColumn<Row> | null;
  windowStart: number;
}

/** The text of a list or table without an `announce` formatter. */
export const gridText: CatalogSource<GridMessages> = /* @__PURE__ */ messageSource({
  grid: {
    row: (position, count) => `Row ${position} of ${count}`,
    selectAll: 'Select all rows',
    selectRow: (name) => `Select ${name}`,
  },
});

/** The tag that names a grid in a diagnostic: the elements render it into a `<div>` of their own. */
export function gridTag(container: HTMLElement): string {
  const parent = container.parentElement;
  return (parent?.localName.includes('-') ? parent : container).localName;
}

/** The row data backing a rank, if it is in the current window (else null). */
export function rowAt<Row>(s: VirtualListState<Row>, rank: number): Row | null {
  return s.rows[rank - s.windowStart] ?? null;
}

/** The entry that shows the row at `rank`, if {@link isRendered} says that one does. */
export const entryAt = <Row>(s: VirtualListState<Row>, rank: number): PoolEntry<Row> | undefined =>
  s.lifted?.pos.peek() === rank ? s.lifted : s.pool[rank % s.pool.length];

/**
 * Whether `rank` has a shown row host. The list renders only the viewport's slice of a large data
 * window, so a rank can be in the window (`rowAt` non-null) without being rendered.
 */
export function isRendered<Row>(s: VirtualListState<Row>, rank: number): boolean {
  const entry = entryAt(s, rank);
  return entry !== undefined && entry.pos.peek() === rank && entry.data.peek() !== null;
}

/** The cells of the row at `rank`, one for each column; the header's for those that are not rendered. */
export function rowCells<Row>(s: VirtualListState<Row>, rank: number): ArrayLike<Element> {
  const header = s.header.children;
  const own = isRendered(s, rank) ? entryAt(s, rank)?.host.children : undefined;
  if (own === undefined || own.length === header.length) return own ?? header;
  const cells = [...header];
  for (const cell of own) cells[columnOf(cell)] = cell;
  return cells;
}

export function viewportHeight<Row>(s: VirtualListState<Row>): number {
  return s.options.viewportHeight ?? s.container.clientHeight;
}

/** What the header covers of the viewport while the rows scroll below it. */
export const coveredHeight = <Row>(s: VirtualListState<Row>): number =>
  s.headerSticks ? s.headerHeight : 0;

/** Draw a header that scrolls with the rows as far up as they are drawn. */
export function placeHeader<Row>(s: VirtualListState<Row>): void {
  const { shift } = s.scroll;
  s.header.style.transform = s.headerSticks || shift === 0 ? '' : `translateY(${-shift}px)`;
}

/**
 * Let the header stick, unless that leaves the rows less than half of the grid. It moves no row on the screen:
 * only the position, which counts from the first row, is then another. A grid without a height, as a hidden
 * one, keeps its header as it is.
 */
export function stickHeader<Row>(s: VirtualListState<Row>, room = viewportHeight(s)): void {
  const sticks = 2 * s.headerHeight <= room;
  if (room <= 0 || sticks === s.headerSticks) return;
  s.headerSticks = sticks;
  s.header.style.position = sticks ? 'sticky' : 'relative';
  placeHeader(s);
}

/** Whether the position `offset` shows the header at its place above the first row. A list there stays there
 * when the header changes, by scrolling to the negative height of the header. */
export const isAtStart = <Row>(s: VirtualListState<Row>, offset: number): boolean =>
  offset < 0 || (offset === 0 && s.headerSticks);

/** What the container shows, read together: a look after the rows were written makes the browser lay them
 * out. */
export interface Viewport {
  readonly height: number;
  /** The scroll position, see virtual-list-scroll.ts. */
  readonly offset: number;
}

export function readViewport<Row>(s: VirtualListState<Row>): Viewport {
  const height = viewportHeight(s);
  stickHeader(s, height);
  return { height, offset: s.scroll.now() };
}

/**
 * Tell the host the window the viewport now needs. Skipped when that range equals the last one
 * told: the request is a standing one, so repeating it only re-posts an identical `setWindow`
 * (several per frame from a trackpad scroll inside one row).
 */
export function emitWindow<Row>(s: VirtualListState<Row>, view: Viewport = readViewport(s)): void {
  if (!s.options.onWindowChange) return;
  // Header-offset arithmetic lives in virtual-list-layout.ts's computeVisibleRange.
  const range = computeVisibleRange(
    view.offset,
    view.height,
    coveredHeight(s),
    s.layout,
    s.overscan,
    s.keptRows
  );
  const last = s.lastWindow;
  if (last !== null && last.start === range.start && last.end === range.end) return;
  s.lastWindow = range;
  s.options.onWindowChange(range.start, range.end);
}

/** The DOM id of the cell at 0-based `colIndex` of the row at `rank`; only an active cell has one. */
export function cellDomId<Row>(s: VirtualListState<Row>, rank: number, colIndex: number): string {
  return `${s.rowDomId(rank)}-cell-${colIndex + 1}`;
}

/** Point an ARIA attribute of `el` at `id`. A write of the value that is there would still reach every
 * observer and the accessibility tree. */
function setReference(el: HTMLElement, attribute: string, id: string): void {
  if (el.getAttribute(attribute) !== id) el.setAttribute(attribute, id);
}

/**
 * Give the row that has focus as a whole its own content as its name, and take the name off the row
 * that had it. VoiceOver reads nothing of an active row without a name, only of an active cell (#457);
 * NVDA reads the row's content either way. The reference is to the row itself, so it needs no id on
 * the cells, leaves out hidden columns, and takes an `aria-label` from `rowAttrs` when there is one.
 * While a cell is active the row has no name: VoiceOver would repeat it with every cell.
 */
function nameRow<Row>(s: VirtualListState<Row>, host: HTMLElement | null): void {
  const own = (row: HTMLElement): boolean =>
    row.getAttribute('aria-labelledby')?.startsWith(s.rowIdPrefix) === true;
  if (s.namedRow !== null && s.namedRow !== host && own(s.namedRow)) {
    s.namedRow.removeAttribute('aria-labelledby');
  }
  s.namedRow = host;
  // An `aria-labelledby` from `rowAttrs` stays.
  if (host && (own(host) || !host.hasAttribute('aria-labelledby'))) {
    setReference(host, 'aria-labelledby', host.id);
  }
}

/**
 * Point `aria-activedescendant` at the cursor: the active cell when there is one (see
 * {@link VirtualListState.activeColumn}), else the row. While the cursor row is not rendered (it is
 * scrolled out of the slice, still to be delivered, or gone) the attribute is removed: every id it
 * names exists.
 */
export function nameCursor<Row>(s: VirtualListState<Row>): void {
  s.namesCursor = true;
  const rank = s.selected.peek();
  if (!isRendered(s, rank)) {
    nameRow(s, null);
    s.container.removeAttribute('aria-activedescendant');
    return;
  }
  const key = s.activeColumn.peek();
  const colIndex = key === null ? -1 : s.columns.findIndex((c) => c.key === key);
  nameRow(s, colIndex < 0 ? (entryAt(s, rank)?.host ?? null) : null);
  setReference(
    s.container,
    'aria-activedescendant',
    colIndex < 0 ? s.rowDomId(rank) : cellDomId(s, rank, colIndex)
  );
}

/**
 * Keep the reference true after the rendered rows changed. A reference to anything but a row or cell
 * of this list (a focused header, virtual-list-header.ts) is left to whoever wrote it.
 */
export function syncCursorReference<Row>(s: VirtualListState<Row>): void {
  if (!s.namesCursor) return;
  const current = s.container.getAttribute('aria-activedescendant');
  if (current === null || current.startsWith(s.rowIdPrefix)) nameCursor(s);
}

export function announce<Row>(s: VirtualListState<Row>, rank: number): void {
  nameCursor(s);
  s.live.textContent =
    s.options.announce?.(rank, s.count) ??
    untrack(() => gridText.read(s.options.messages)).row(rank + 1, s.count);
}

export function scrollIntoView<Row>(s: VirtualListState<Row>, rank: number): void {
  // Header-offset arithmetic lives in virtual-list-layout.ts's computeScrollAdjustment.
  const adjustment = computeScrollAdjustment(
    rank,
    s.scroll.now(),
    viewportHeight(s),
    coveredHeight(s),
    s.layout
  );
  if (adjustment !== null) s.scroll.to(adjustment);
  s.growth?.aim(rank);
}
