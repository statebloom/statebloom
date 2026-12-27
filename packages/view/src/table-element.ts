// `<sb-table>`: `createTable` as an element. The rows, selection, callbacks and lifecycle are
// `GridElement`'s (see virtual-list-element.ts); this adds the table's own: sortable headers, the caption,
// the shared column template and the reflected filters. As `createTable` does, it never sorts or
// filters: the host answers `sort-change` with the rows in the new order.
import { defineElement, tag as resolveTag } from './define-element.js';
import type { GridMessages, MessageSource, TableMessages } from './messages.js';
import {
  createTable,
  type SortDirection,
  type TableColumn,
  type TableHandle,
  type TableOptions,
  type TableSortState,
  tableText,
} from './table.js';
import { type GridConfiguration, GridElement } from './virtual-list-element.js';
import type { VirtualListOptions } from './virtual-list.js';

/** Configuration for `<sb-table>`. */
export interface TableConfiguration<Row>
  extends
    GridConfiguration<Row>,
    Pick<
      TableOptions<Row>,
      'filters' | 'globalFilter' | 'gridTemplateColumns' | 'onSort' | 'sort'
    > {
  /** The accessible name of the grid. */
  readonly caption: string;
  /** The columns. Rendered cells run again when this is a new array, so keep it across renders when
   * nothing in it changed. */
  readonly columns: ReadonlyArray<TableColumn<Row>>;
}

/** Detail of `sort-change`: the arguments of `onSort`. */
export interface SortChangeDetail {
  readonly columnKey: string;
  readonly direction: SortDirection | 'none';
}

/**
 * `<sb-table>`: {@link createTable} as an element, for a page or framework that has no lit-html. Give the
 * tag a height, then set `configuration`; set a new one whenever the rows, columns, sort, filters or
 * selection change. Activating a header calls `onSort` and dispatches `sort-change`, and the header
 * shows the new direction; the host then sets the sorted rows (`applyTableQuery` sorts and filters rows
 * in memory). `sort` is applied when it differs from the previous configuration's.
 */
export class TableElement<Row = unknown> extends GridElement<
  Row,
  TableColumn<Row>,
  TableConfiguration<Row>,
  TableHandle<Row>,
  GridMessages & TableMessages
> {
  /** The sort the headers show: the user's last, or the last one the host set. */
  #sort: TableSortState | null = null;

  protected override get messageSource(): MessageSource<GridMessages & TableMessages> {
    return tableText;
  }

  protected override shape(configuration: TableConfiguration<Row>): unknown[] {
    return [
      ...super.shape(configuration),
      this.messages?.sort,
      configuration.columns.map(({ filterable, searchable, sortable }) => [
        filterable,
        searchable,
        sortable,
      ]),
    ];
  }

  protected create(
    options: VirtualListOptions<Row> & { readonly columns: ReadonlyArray<TableColumn<Row>> },
    { caption }: TableConfiguration<Row>
  ): TableHandle<Row> {
    return createTable<Row>({
      ...options,
      caption,
      onSort: (columnKey, direction) => {
        this.#sort = direction === 'none' ? null : { columnKey, direction };
        this.configuration?.onSort?.(columnKey, direction);
        this.dispatchEvent(
          new CustomEvent<SortChangeDetail>('sort-change', {
            bubbles: true,
            composed: true,
            detail: { columnKey, direction },
          })
        );
      },
      ...(this.messages && { messages: this.messages }),
    });
  }

  protected gridLabel(configuration: TableConfiguration<Row>): string {
    return configuration.caption;
  }

  protected override updateParts(
    table: TableHandle<Row>,
    container: HTMLElement,
    next: TableConfiguration<Row>,
    before: TableConfiguration<Row> | null
  ): void {
    const { filters = {}, globalFilter = '', gridTemplateColumns, sort } = next;
    if (before === null) this.#sort = sort ?? null;
    else if (sort !== undefined && JSON.stringify(sort) !== JSON.stringify(before.sort)) {
      this.#sort = sort;
    }
    table.setSort(this.#sort);
    table.setFilters(filters);
    table.setGlobalFilter(globalFilter);
    // What `createTable`'s `gridTemplateColumns` writes, kept current.
    if (gridTemplateColumns === undefined) container.style.removeProperty('--vlist-cols');
    else container.style.setProperty('--vlist-cols', gridTemplateColumns);
  }
}

/** StateBloom's default tag for the table (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineTable} to register under another. */
export const TABLE_DEFAULT_TAG = 'sb-table';

/**
 * Register {@link TableElement} under `tag` (default {@link TABLE_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineTable(tag: `${string}-${string}` = resolveTag('table')): void {
  defineElement(tag, TableElement);
}

// The default-prefix tag and the table's own event (see `virtual-list-element.ts` for the others).
declare global {
  interface HTMLElementEventMap {
    'sort-change': CustomEvent<SortChangeDetail>;
  }
  interface HTMLElementTagNameMap {
    // oxlint-disable-next-line typescript/no-explicit-any -- as for `sb-virtual-list`
    'sb-table': TableElement<any>;
  }
}
