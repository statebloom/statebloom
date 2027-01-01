// `<sb-table>`: `createTable` as an element. The rows, selection, events and lifecycle are those of
// `<sb-virtual-list>` (see grid-view.ts); this adds the table's own: sortable headers, the caption and the
// reflected filters. As `createTable` does, it never sorts or filters: the host answers `sort-change` with
// the rows in the new order.
import type { TemplateResult } from 'lit-html';
import { declaredElement, emitDeclared } from './declared-element.js';
import { setDefaultDisplay } from './default-display.js';
import { defineElement, tag as resolveTag } from './define-element.js';
import { eventType } from './define-view.js';
import { declareElement } from './element-declaration.js';
import { elementFactory } from './element-factory.js';
import {
  gridEvents,
  type GridFactoryOptions,
  gridProperties,
  gridProps,
  GridView,
} from './grid-view.js';
import {
  createTable,
  type SortDirection,
  type TableColumn,
  type TableColumnFilters,
  type TableHandle,
  type TableSortState,
  tableText,
} from './table.js';
import type { VirtualList } from './virtual-list.js';

/** Detail of `sort-change`. */
export interface SortChangeDetail {
  readonly columnKey: string;
  readonly direction: SortDirection | 'none';
}

/** What `<sb-table>` takes. */
export const tableDeclaration = /* @__PURE__ */ declareElement({
  props: {
    /** The accessible name of the grid. */
    caption: { type: 'string' },
    ...gridProps,
    /** The search term the rows are filtered by. It marks the headers of the `searchable` columns; the
     * element does not filter `rows`. */
    globalFilter: '',
  },
  properties: {
    /** The columns. Rendered cells run again when this is a new array, so keep it across renders when
     * nothing in it changed. */
    columns: undefined as ReadonlyArray<TableColumn<never>> | undefined,
    ...gridProperties,
    /** The sort the headers show, or `null` for none. It follows the user; the element does not sort
     * `rows`. */
    sort: undefined as TableSortState | null | undefined,
    /** The values each column is filtered by. They mark the headers of the `filterable` columns; the
     * element does not filter `rows`. */
    filters: undefined as TableColumnFilters | undefined,
  },
  events: {
    ...gridEvents,
    /** The user activated a header, which shows the new direction. Answer with the rows in that order. */
    'sort-change': eventType<SortChangeDetail>(),
  },
  messages: tableText,
  names: '[role="grid"]',
  required: ['caption', 'rowHeight', 'columns', 'rows', 'rowId'],
});

/**
 * `<sb-table>`: a table of any length that renders only the rows in view, with sortable headers. Give the
 * tag a height, a `caption` and a `row-height`, and set `columns`, `rows` and `rowId`. Write the rows in
 * the new order when `sort-change` fires (`applyTableQuery` sorts and filters rows in memory).
 */
export class TableElement<Row = unknown> extends /* @__PURE__ */ declaredElement(tableDeclaration) {
  declare columns: ReadonlyArray<TableColumn<Row>> | undefined;
  declare rowAttrs: ((row: Row) => Record<string, string | undefined>) | undefined;
  declare rowId: ((row: Row) => string) | undefined;
  declare rowLabel: ((row: Row) => string) | undefined;
  declare rows: ReadonlyArray<Row | null> | undefined;
  declare rowTestId: ((row: Row) => string | undefined) | undefined;
  #grid: GridView<Row, TableColumn<Row>, TableHandle<Row>> | undefined;

  public override connectedCallback(): void {
    setDefaultDisplay(this, 'flex');
    this.style.flexDirection = 'column';
    super.connectedCallback();
    this.#grid?.restoreScroll();
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#grid?.disconnected();
  }

  /** Move the cursor to the row at `rank` and scroll it into view, as the arrow keys do. */
  public selectIndex(rank: number): void {
    this.#list?.selectIndex(rank);
  }

  /** Open the editor of the cursor row: of column `columnKey`, else of the active or first editable
   * cell. */
  public beginEdit(columnKey?: string): void {
    this.#list?.beginEdit(columnKey);
  }

  /** Close the open row preview, when the host dismissed what it showed for it. */
  public closePreview(): void {
    this.#list?.closePreview();
  }

  protected override get focusTarget(): HTMLElement | null {
    return this.#grid?.container ?? null;
  }

  /** The list with every written option in it. */
  get #list(): VirtualList<Row> | undefined {
    this.flushUpdate();
    return this.#grid?.parts?.list;
  }

  protected override template(): HTMLElement {
    this.#grid ??= new GridView<Row, TableColumn<Row>, TableHandle<Row>>({
      create: (options) =>
        createTable<Row>(
          // Not a copy, which would read the live `messages` once.
          Object.assign(options, {
            caption: this.caption ?? '',
            onSortChange: (columnKey: string, direction: SortDirection | 'none') => {
              this.sort = direction === 'none' ? null : { columnKey, direction };
              this.emit('sort-change', { columnKey, direction });
            },
            sort: this.sort ?? null,
          })
        ),
      emit: (name, detail) => emitDeclared(this, tableDeclaration, name, detail),
      rowText: (position, count) => this.text.row(position, count),
      select: (selection) => (this.selection = selection),
      shape: (columns) => [
        this.messages?.sort,
        columns.map(({ filterable, searchable, sortable }) => [filterable, searchable, sortable]),
      ],
    });
    return this.#grid.container;
  }

  protected override updated(): void {
    // Before the rows, which are in the order of a sort that was written with them.
    this.#grid?.parts?.setSort(this.sort ?? null);
    this.#grid?.update(this, this.caption ?? '');
    const table = this.#grid?.parts;
    if (!table) return;
    table.setFilters(this.filters ?? {});
    table.setGlobalFilter(this.globalFilter);
  }
}

/** The options of {@link table}. */
export type TableFactoryOptions<Row> = GridFactoryOptions<
  typeof tableDeclaration,
  Row,
  TableColumn<Row>
>;
const create = /* @__PURE__ */ elementFactory(TableElement, 'table');

/**
 * `<sb-table>` for a lit template:
 *
 * ```ts
 * table({ caption: 'Tasks', columns, onSortChange: load, rowHeight: 'calc(1lh + 0.75rem)', rowId: (task) => task.id, rows: tasks() });
 * ```
 */
export function table<Row>(options: TableFactoryOptions<Row>): TemplateResult {
  return create(options as Parameters<typeof create>[0]);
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

// The default-prefix tag and the table's own event (see `grid-view.ts` for the others).
declare global {
  interface HTMLElementEventMap {
    'sort-change': CustomEvent<SortChangeDetail>;
  }
  interface HTMLElementTagNameMap {
    // oxlint-disable-next-line typescript/no-explicit-any -- as for `sb-virtual-list`
    'sb-table': TableElement<any>;
  }
}
