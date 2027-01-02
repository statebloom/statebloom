// Headless Table. Table does not re-implement virtualization, row selection, or grid keyboard
// navigation: virtual-list.ts already ships all of that (recycled/virtualized `role="grid"`, a
// `VirtualListColumn<Row>` config, a `role="columnheader"` header row, `role="gridcell"` cells with
// `aria-colindex`/`aria-colcount`, `aria-multiselectable` + row-level `aria-selected`
// multi-selection with `onCursorChange`/`onSelectionChange` hooks, roving grid keyboard nav, and a live
// region). Per ADR-0010 §5, a data/config-driven primitive stays a config-object factory rather than
// authored compound parts (nobody hand-authors 10k rows), so Table is `createTable(options)`
// composing `createVirtualList(options)` for the body.
//
// What Table adds over virtual-list:
//  1. Sortable column headers: the `aria-sort` affordance virtual-list lacks. Table augments the
//     header row virtual-list already renders: each sortable `role="columnheader"` gains an
//     `aria-sort` attribute and cycles none→ascending→descending→none on click and on Enter/Space,
//     firing `onSortChange(columnKey, direction)`. The header row joins the grid's keyboard model instead
//     of adding Tab stops: virtual-list-header.ts has the keys, which the headers of a list share. The header
//     cell is the control, so what says it can be activated is its description (the `sort` message), not a
//     `button` nested in it, which would be a second element for the grid's focus to name.
//     Headless: Table never re-sorts the data; it emits the hook, and the consumer re-sorts and
//     feeds the new row order back through `apply()`. Single-sort: sorting one column resets every
//     other.
//  2. A caption: the grid's accessible name (`aria-label` on the `role="grid"` container).
//  3. Pass-through of virtual-list's selection/activate hooks and handle (via `TableHandle.list`),
//     so selection and grid keyboard nav are delegated, never reinvented.
//  4. Query state: column filters and a global search term, composed with the sort into one
//     readable `TableQuery`, and reflected as `data-filtered` on the affected headers. Headless in
//     the same sense as the sort: Table never filters the rows, and it emits no filter hook at all,
//     because it renders no filter controls and therefore has no filter gesture.
//
// It composes virtual-list as-is. Column alignment between the augmented header and the virtualized
// body is one shared `--sb-virtual-list-columns` grid-template on the container, driven by `gridTemplateColumns`:
// virtual-list lays out the header and every data row as a CSS grid reading that property inline,
// so one template aligns them without any stylesheet.
import {
  type VirtualListColumn,
  type VirtualList,
  type VirtualListOptions,
  createList,
} from './virtual-list.js';
import {
  type GridMessages,
  messageSource,
  type MessageSource,
  type TableMessages,
} from './messages.js';
import { untrack } from './signals.js';
import { addHeaderControl } from './virtual-list-header.js';
import { awaitsSortedRows } from './virtual-list-rows.js';
import { gridText } from './virtual-list-state.js';
import { countLeading, PRESSABLE_CLASS } from './virtual-list-scaffold.js';
import type { ProjectionDelta } from '@statebloom/boundaries';

/** The text of the table, and of the list in it. */
export const tableText: MessageSource<GridMessages & TableMessages> = /* @__PURE__ */ messageSource(
  { table: { sort: 'Activate to sort' } },
  gridText
);

/** The two directed sort states a column can be in (the third, `none`, is the absence of a sort). */
export type SortDirection = 'ascending' | 'descending';

/** The single active sort (single-sort), or `null` when nothing is sorted. */
export interface TableSortState {
  columnKey: string;
  direction: SortDirection;
}

/**
 * Per-column value filters: column key → the values to keep. An absent key or an empty array
 * leaves the column unfiltered.
 */
export type TableColumnFilters = Readonly<Record<string, readonly string[]>>;

/**
 * What subset, in what order, this table currently shows: the single object a consumer hands to its
 * data layer (a backend query, or the opt-in in-memory `applyTableQuery`). `sort` reuses
 * {@link TableSortState} rather than restating it, so `query.sort` round-trips straight back into
 * {@link TableHandle.setSort}: one type per concept, so a sort state cannot come to mean two
 * different things on one handle.
 */
export interface TableQuery {
  columnFilters: TableColumnFilters;
  globalFilter: string;
  sort: TableSortState | null;
}

/** A virtual-list {@link VirtualListColumn} plus Table's per-column query flags. */
export interface TableColumn<Row> extends VirtualListColumn<Row> {
  /** Eligible for a consumer-owned value filter; enables `data-filtered` reflection on its header. */
  filterable?: boolean;
  /**
   * The closed set of values this column offers a filter control. Uses the same shape as
   * `CellEditor.options` (`virtual-list.ts`) so this package has one shape for enumerated column
   * values; a bare `string[]` would force every consumer that renders labels through i18n to carry
   * a parallel label map.
   */
  filterOptions?: ReadonlyArray<{ label: string; value: string }>;
  /** Participates in `globalFilter`; enables `data-filtered` reflection while a search is active. */
  searchable?: boolean;
  /**
   * When true this column's header gets `aria-sort` and is operable by click, and by Enter/Space
   * once the header row has the grid's focus (ArrowUp from the first row, then Left/Right).
   */
  sortable?: boolean;
  /**
   * Comparable/filterable scalar for this column. Not `VirtualListColumn.cell`, which returns `unknown` (it may
   * be a lit-html result), and not `CellEditor.value`'s `string`: `number` keeps numeric columns off
   * a lexicographic ordering, and `null` must survive the accessor because a NULL has to sort last
   * in both directions; coercing it to `''` here would make that undecidable downstream. Required
   * only when using the in-memory row model; a server-backed consumer resolves the query in its
   * backend and omits this.
   */
  value?: (row: Row) => string | number | null;
}

/**
 * {@link createTable} options. A superset of {@link VirtualListOptions} (every field threads through
 * to the composed virtual-list) minus `columns` (widened to {@link TableColumn}), plus Table's
 * additional fields: `caption` (accessible name), `gridTemplateColumns` (header/body column
 * alignment), `onSortChange` (the sort hook), and optional controlled initial `sort`/`filters`/
 * `globalFilter` state.
 */
export interface TableOptions<Row> {
  /** Passed through to `VirtualListOptions.announce`: locale-aware live-region formatter. */
  announce?: (rank: number, count: number) => string;
  /** Accessible name for the grid (`aria-label` on the `role="grid"` container). */
  caption: string;
  columns: ReadonlyArray<TableColumn<Row>>;
  /** Scroll viewport; virtual-list decorates it into the `role="grid"` in place. */
  container: HTMLElement;
  /** Controlled initial column filters reflected as `data-filtered` at mount (like `sort`). */
  filters?: TableColumnFilters;
  /** Controlled initial global search term (like `sort`); `setGlobalFilter` moves it after. */
  globalFilter?: string;
  /**
   * CSS `grid-template-columns` shared by the header row and every data row so their columns align.
   * Set as the `--sb-virtual-list-columns` custom property on the container; the header and each data row are
   * laid out inline as CSS grids reading it, so no stylesheet is needed for alignment. Omit
   * it for equal-width columns. Tracks must be content-independent (fixed lengths / `fr` /
   * `minmax(0, …)`), never `auto`/`max-content`: each row is its own independent grid, so only
   * content-independent tracks align across rows. Cells clip what does not fit; theming (colours,
   * borders, gaps, the sticky header's background) targets `[data-virtual-list]` in your own CSS. Tracks that
   * are together wider than the container make the table scroll sideways, and rows then render only
   * the cells in view, a few beside them, and those in use.
   */
  gridTemplateColumns?: string;
  /**
   * See `VirtualListOptions.keymap`. While the header row has focus, its keys neither preview nor
   * select a row, and the header's own keys keep their action (Enter and Space sort).
   */
  keymap?: VirtualListOptions<Row>['keymap'];
  /** Overrides the built-in text of the table. `announce` wins over `row`. */
  messages?: Partial<GridMessages & TableMessages> | undefined;
  /** See `VirtualListOptions.multiselectable`. */
  multiselectable?: boolean;
  onCursorChange?: (rank: number, row: Row | null) => void;
  onEditCommit?: VirtualListOptions<Row>['onEditCommit'];
  /** See `VirtualListOptions.onItemMove`. */
  onItemMove?: VirtualListOptions<Row>['onItemMove'];
  onRowActivate?: (rank: number, row: Row | null) => void;
  /** See `VirtualListOptions.onSelectionChange`: `all` reports a select-all, `pending` the selected
   * ranks without a loaded row. */
  onSelectionChange?: VirtualListOptions<Row>['onSelectionChange'];
  /**
   * Fired when a sortable header is activated. `direction` cycles none→ascending→descending→none.
   * Headless: Table only emits; the consumer re-sorts the data and feeds the new order back through
   * `TableHandle.apply()`. `columnKey` is the activated column's `key`.
   */
  onSortChange?: (columnKey: string, direction: SortDirection | 'none') => void;
  onWindowChange?: (start: number, end: number) => void;
  overscan?: number;
  /** See `VirtualListOptions.reorderColumn`. While the table is sorted, no row can be moved. */
  reorderColumn?: boolean;
  /** See `VirtualListOptions.restore`; the snapshot comes from `TableHandle.list`. */
  restore?: VirtualListOptions<Row>['restore'];
  rowAttrs?: VirtualListOptions<Row>['rowAttrs'];
  /** See `VirtualListOptions.rowHeight`: a number of pixels, a CSS length that follows the font, or
   * `'auto'` for rows as high as their text. */
  rowHeight: number | string;
  rowId?: (row: Row) => string;
  /** See `VirtualListOptions.rowLabel`. */
  rowLabel?: (row: Row) => string;
  rowTestId?: (row: Row) => string | undefined;
  /** See `VirtualListOptions.selectionColumn`. `gridTemplateColumns` leaves its width out. */
  selectionColumn?: boolean;
  /** Controlled initial sort reflected as `aria-sort` at mount; user clicks + `setSort` move it after. */
  sort?: TableSortState | null;
  viewportHeight?: number;
}

/**
 * The handle a host drives a Table through. `apply`/`dispose` mirror the composed virtual-list;
 * `list` is the virtual-list handle itself, so the full selection/edit API (`selectIndex`,
 * `toggleSelection`, `selectAll`, `beginEdit`, …) is delegated and never reimplemented. `sort`/`setSort`
 * and `filters`/`globalFilter`/`setFilters`/`setGlobalFilter` expose the query state Table owns on
 * top, composed for reading as one {@link TableQuery}.
 */
export interface TableHandle<Row> {
  apply(delta: ProjectionDelta<Row>): void;
  dispose(): void;
  readonly filters: TableColumnFilters;
  readonly globalFilter: string;
  /** The composed virtual-list: selection, keyboard nav, and inline edit all live here. */
  readonly list: VirtualList<Row>;
  /**
   * Sort and both filter kinds as one object, for handing to a data layer. Read live: each read
   * returns a fresh snapshot of the current state, so a value read earlier never mutates under the
   * caller and a value read now is never stale (a cached object could only be one or the other).
   */
  readonly query: TableQuery;
  /**
   * Replace the column filters. Reflects `data-filtered`; emits nothing: the primitive renders no
   * filter controls, so there is no filter gesture, and a hook here could only ever fire in
   * response to the consumer's own call. (`setSort` likewise does not fire `onSortChange`.)
   */
  setFilters(next: TableColumnFilters): void;
  /** Replace the global search term. Reflects `data-filtered` on searchable headers; emits nothing. */
  setGlobalFilter(next: string): void;
  /** Programmatically set (or clear) the sort. Reflects `aria-sort`; does not fire `onSortChange`. Call it
   * before you apply the rows in the new order: the first rows after a changed sort do not slide. */
  setSort(next: TableSortState | null): void;
  readonly sort: TableSortState | null;
}

/** Per-process sequence for header cell DOM ids, so two tables on one page never share one. */
let tableSeq = 0;

/** Advance a single-sort state for the activated column: none→ascending→descending→none. */
function nextSortDirection(
  current: TableSortState | null,
  columnKey: string
): SortDirection | 'none' {
  if (!current || current.columnKey !== columnKey) return 'ascending';
  if (current.direction === 'ascending') return 'descending';
  return 'none';
}

/**
 * Build a headless Table that composes {@link createVirtualList} for the virtualized body and adds
 * sortable headers + a caption + selection pass-through. See the module header for the split.
 */
export function createTable<Row>(options: TableOptions<Row>): TableHandle<Row> {
  const { columns, container } = options;

  // ── Compose virtual-list for the body ──────────────────────────────────────
  // `TableOptions` is a superset of the list's options, so it is passed whole: the list ignores the
  // fields only Table reads. The cast is for `exactOptionalPropertyTypes`: Table's pass-through
  // fields admit an explicit `undefined`, which the list treats as omitted.
  const { list, state } = createList(options as VirtualListOptions<Row>);

  // ── Caption: the grid's accessible name ────────────────────────────────────
  // virtual-list snapshots container attrs for restore on dispose but not aria-label, so Table owns
  // this attribute's full lifecycle (set here, removed in dispose()).
  container.setAttribute('aria-label', options.caption);

  // ── Column alignment: one shared grid-template on header + body ─────────────
  if (options.gridTemplateColumns !== undefined) {
    container.style.setProperty('--sb-virtual-list-columns', options.gridTemplateColumns);
  }

  // ── Sortable headers ───────────────────────────────────────────────────────
  let currentSort: TableSortState | null = options.sort ?? null;
  interface SortableCell {
    cell: HTMLElement;
    key: string;
  }
  const sortableCells: SortableCell[] = [];
  const headerIdPrefix = `sb-table-${(tableSeq += 1)}-header-`;
  const disposers: Array<() => void> = [];

  // ── Query state ────────────────────────────────────────────────────────────
  // Table stores and reflects the query; it never filters rows, just as it never re-sorts them
  // (module header). The consumer resolves the query and feeds the result back through `apply()`.
  let currentFilters: TableColumnFilters = options.filters ?? {};
  let currentGlobalFilter = options.globalFilter ?? '';

  interface FilterableCell {
    cell: HTMLElement;
    filterable: boolean;
    key: string;
    searchable: boolean;
  }
  // Collected in the same header pass as `sortableCells`, because the two capabilities are
  // independent: a searchable-but-not-sortable column (the `title` case) is invisible to
  // `sortableCells`, and a second pass would have to re-walk cells the sort pass has already
  // rewritten from scratch with `replaceChildren`.
  const filterableCells: FilterableCell[] = [];

  // ADR-0008 `data-filtered` styling hook, per header cell, matching `data-sort`'s placement,
  // because both answer "what is this column doing?", not "what is this grid doing?". A column is
  // narrowed when it is `filterable` and its value set is non-empty, or when it is `searchable` and
  // a non-blank global search is running. Absent key, empty array, and a whitespace-only search all
  // count as unfiltered, so the reflection and the predicate can never disagree about what
  // "filtered" means.
  const applyFilterAttrs = (): void => {
    const searching = currentGlobalFilter.trim() !== '';
    for (const { cell, filterable, key, searchable } of filterableCells) {
      const active =
        (filterable && (currentFilters[key]?.length ?? 0) > 0) || (searchable && searching);
      cell.toggleAttribute('data-filtered', active);
    }
  };

  // Reflect `currentSort` onto every sortable header's `aria-sort` (single-sort: at most one is not
  // `none`). Also mirrors an ADR-0008 `data-sort` state attribute for styling.
  const applySortAttrs = (): void => {
    // In the order of a column, no row has a place of the user's choice.
    state.reorder?.allow(currentSort === null);
    for (const { cell, key } of sortableCells) {
      const dir = currentSort && currentSort.columnKey === key ? currentSort.direction : 'none';
      cell.setAttribute('aria-sort', dir);
      if (dir === 'none') delete cell.dataset.sort;
      else cell.dataset.sort = dir;
    }
  };

  const cycle = (columnKey: string): void => {
    const dir = nextSortDirection(currentSort, columnKey);
    currentSort = dir === 'none' ? null : { columnKey, direction: dir };
    awaitsSortedRows.add(container);
    applySortAttrs();
    options.onSortChange?.(columnKey, dir);
  };

  // The list renders its header row once, when it is created, so the cells exist and what is written on
  // them here stays. Those of the list's own columns are not of `columns`.
  const headerCells = [...state.header.children].slice(
    countLeading(state.columns)
  ) as HTMLElement[];
  for (const [i, col] of columns.entries()) {
    const cell = headerCells[i]!;
    if (col.filterable === true || col.searchable === true) {
      filterableCells.push({
        cell,
        filterable: col.filterable === true,
        key: col.key,
        searchable: col.searchable === true,
      });
    }
    // Everything below is the sort affordance only. A filterable/searchable column that is not
    // sortable stops here deliberately: it has nothing to activate, so giving it a focusable
    // `role="button"` or an `aria-sort="none"` would be an a11y defect, not harmless extra markup.
    if (!col.sortable) continue;
    // The header cell itself is the control: it keeps its content and `role="columnheader"`, is
    // never a Tab stop (the grid is one), and is reached with the grid's keys (virtual-list-header.ts).
    cell.id = `${headerIdPrefix}${i + 1}`;
    cell.dataset.sortable = '';
    cell.classList.add(...PRESSABLE_CLASS.split(' '));
    addHeaderControl(state, { cell, press: () => cycle(col.key), target: cell });
    sortableCells.push({ cell, key: col.key });
  }
  if (sortableCells.length > 0) {
    // One hidden element describes every sortable header. It sits outside the header row, so it
    // is in no header's name or text, and `hidden` keeps it out of the grid's children too.
    const hint = document.createElement('span');
    hint.id = `${headerIdPrefix}hint`;
    hint.hidden = true;
    const describe = (): void => {
      hint.textContent = untrack(() => tableText.read(options.messages)).sort;
    };
    describe();
    disposers.push(tableText.subscribe(describe));
    container.append(hint);
    for (const { cell } of sortableCells) cell.setAttribute('aria-describedby', hint.id);
    disposers.push(() => hint.remove());
  }
  applySortAttrs(); // reflect any controlled initial sort
  applyFilterAttrs(); // …and any controlled initial filters/globalFilter

  return {
    apply: (delta) => list.apply(delta),
    dispose() {
      for (const dispose of disposers) dispose();
      container.removeAttribute('aria-label');
      // Table owns `data-filtered`'s full lifecycle the way it owns `aria-label`'s: virtual-list
      // snapshots neither, so an undone Table must leave the header cells as it found them.
      for (const { cell } of filterableCells) delete cell.dataset.filtered;
      if (options.gridTemplateColumns !== undefined)
        container.style.removeProperty('--sb-virtual-list-columns');
      list.dispose();
    },
    get filters() {
      return currentFilters;
    },
    get globalFilter() {
      return currentGlobalFilter;
    },
    list,
    get query(): TableQuery {
      return {
        columnFilters: currentFilters,
        globalFilter: currentGlobalFilter,
        sort: currentSort,
      };
    },
    setFilters(next) {
      currentFilters = next;
      applyFilterAttrs();
    },
    setGlobalFilter(next) {
      currentGlobalFilter = next;
      applyFilterAttrs();
    },
    setSort(next) {
      if (
        next?.columnKey !== currentSort?.columnKey ||
        next?.direction !== currentSort?.direction
      ) {
        awaitsSortedRows.add(container);
      }
      currentSort = next;
      applySortAttrs();
    },
    get sort() {
      return currentSort;
    },
  };
}
