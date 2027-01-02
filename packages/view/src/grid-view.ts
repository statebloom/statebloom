// `GridView`: the list or table inside `<sb-virtual-list>` (virtual-list-element.ts) and `<sb-table>`
// (table-element.ts). `createVirtualList` needs a container that is already in the document and
// takes changes through its handle; the elements take options. This turns the one into the other. Design
// reasoning: packages/view/DESIGN.md, `grid-view.ts`.
//
// How written options become an update, once per render of the element:
//   - The list is created once and handed stable options that read the current ones, so new
//     formatters and cell functions never need a new list. Rendered rows run their cell functions
//     again only when the `columns` array (or `rowAttrs`/`rowTestId`) is a new one.
//   - `rows`, `start` and `count` are compared with those shown. Nothing changed: nothing is applied.
//     Rows edited in place at their rank: a patch. Anything else: a reset, which `rowId` turns into
//     moves, so the cursor, active cell, selection, open editor and scroll position all follow.
//   - A new row height lays the same list out again.
//   - What the list reads once (overscan, the set of columns, the keymap) is compared too;
//     a change creates the list again on the same container, with its state carried over. Focus in a
//     cell goes to the same control of the new cell, or to the grid when there is none.
//   - `selection` is a state both sides write: the element stores what the user chose before it reports
//     it, and what the host writes is applied.
//
// Rules:
//   - The tag is a flex column and the container inside it fills it, so the host sizes the tag. Without a
//     height every row renders, as in `createVirtualList`.
//   - Everything the element renders is its own (ADR-0017). A cell that returns a DOM node leaves that
//     node's content to the host.
//   - No event fires for what the host itself changed, other than what the list reports after new rows
//     (a selected row that is gone, a preview that shows another row).
//   - A move in the document keeps the list. One that stays out is destroyed, with its observers,
//     listeners and row effects, and created again on reconnect with its state.
import { batch, signal } from './signals.js';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { awaitsSortedRows } from './virtual-list-rows.js';
import { eventType } from './define-view.js';
import type { FactoryOptions } from './element-declaration.js';
import {
  type VirtualListColumn,
  type EditCommit,
  type SelectedRange,
  type VirtualList,
  type VirtualListKeymap,
  type VirtualListOptions,
  type VirtualListSelection,
  type VirtualListSnapshot,
} from './virtual-list.js';
import type { GridMessages } from './messages.js';
import { type CellControl, focusControl, focusedIn, locateControl } from './virtual-list-cells.js';
import type { ItemMoveDetail } from './reorder-window.js';
import { REORDER_COLUMN_KEY, SELECTION_COLUMN_KEY } from './virtual-list-scaffold.js';
import { scrollPositionOf } from './virtual-list-scroll.js';

/** The `keymap` of `<sb-virtual-list>` and `<sb-table>`: {@link VirtualListKeymap}, with a preview that
 * the event `row-preview` reports. */
export interface GridKeymap extends Omit<VirtualListKeymap<unknown>, 'preview'> {
  /** The key that previews the cursor row. */
  readonly preview?: { readonly key: string };
}

/** Detail of `row-activate`. */
export interface RowActivateDetail<Row = unknown> {
  readonly rank: number;
  readonly row: Row | null;
}

/** Detail of `cursor-change`. */
export interface CursorChangeDetail<Row = unknown> {
  readonly rank: number;
  readonly row: Row | null;
}

/** Detail of `selection-change`. */
export interface SelectionChangeDetail<Row = unknown> {
  /** Set after a select-all: every row of the result is selected, but for the ids in `except` and the
   * ranks in `pending`, which were deselected before their row was loaded. */
  readonly all?: {
    readonly except: readonly string[];
    readonly pending: readonly SelectedRange[];
  };
  /** The ids of the selected rows, but for those in `pending`; after a select-all, only of the rows in
   * the current window. */
  readonly ids: readonly string[];
  /** The selected ranks whose row was not loaded yet, as ranges. With the length of `ids` they count the
   * selected rows. Empty after a select-all, where `all` covers them. */
  readonly pending: readonly SelectedRange[];
  /** The ranks of the rows in `ids`, in the same order, as far as they are known. */
  readonly ranks: readonly number[];
  /** The selected rows that are loaded now. */
  readonly rows: readonly Row[];
}

/** Detail of `edit-commit`. */
export type EditCommitDetail<Row = unknown> = Readonly<EditCommit<Row>>;

/** Detail of `window-change`. */
export interface WindowChangeDetail {
  readonly end: number;
  readonly start: number;
}

/** Detail of `row-preview`. */
export interface RowPreviewDetail<Row = unknown> {
  readonly open: boolean;
  readonly rank: number;
  readonly row: Row | null;
}

/** The text of a `row-height`: plain digits are pixels, anything else is a CSS length. */
function parseLength(raw: string): number | string {
  const text = raw.trim();
  const pixels = Number(text);
  return text === '' || !Number.isFinite(pixels) ? text : pixels;
}

/** The options with an attribute that both grid elements have. */
export const gridProps = {
  /** The height of every row and of the header: a number of CSS pixels, or a CSS length such as
   * `calc(1lh + 0.75rem)`, which follows the font. With `auto` the text wraps and each row is as high as
   * its content, after `enableGrowingRows()` from `@statebloom/view/growing-rows`. */
  rowHeight: { type: 'length', parse: parseLength },
  /** The height of the scrolling part in CSS pixels, for an environment without layout. Without it the
   * element measures itself. */
  viewportHeight: { type: 'number' },
  /** How many rows are rendered beyond each edge of the visible part. Default 8. */
  overscan: { type: 'number' },
  /** Lets the user select several rows. Without it a click or an arrow key moves the one current row. */
  multiselectable: false,
  /** Puts a column of checkboxes before the others, for selecting several rows by touch or without a
   * modifier key. Needs `multiselectable`; set `rowLabel` to name the boxes. The selection then stays
   * when the cursor moves or a row opens. */
  selectionColumn: false,
  /** Adds a column of handles, by which the user drags a row or opens a menu that moves it; Alt with the up
   * or down arrow moves the cursor row. Needs `enableReorderableRows()` from
   * `@statebloom/view/reorderable-rows`; set `rowLabel` to name the handles. The element reports a move and
   * does not change `rows`. */
  reorderColumn: false,
  /** How many rows the whole result has. Default: `start` plus the rows given. */
  count: { type: 'number' },
  /** The rank of the first of `rows` in the whole result. */
  start: 0,
} as const;

/** The options without an attribute that both grid elements have. */
export const gridProperties = {
  /** The rows, in order: all of them, or a window of a larger result with `start` and `count`. `null`
   * holds the place of a row that is not loaded. Pass a new array to change them; the same array again
   * is taken as unchanged. */
  rows: undefined as readonly unknown[] | undefined,
  /** The id of a row, which stays the same when the row changes or moves. The cursor, the selection and
   * an open editor follow it from one array of `rows` to the next. */
  rowId: undefined as ((row: never) => string) | undefined,
  /** What the user calls a row, such as its title. It names the row's checkbox in the selection
   * column and its handle in the reorder column. */
  rowLabel: undefined as ((row: never) => string) | undefined,
  /**
   * Stores a move. It runs after `item-move`, unless that was cancelled. When it throws or rejects, the row
   * goes back and the user is told. Write the rows in their new order yourself: a promise that resolves does
   * not do it. It runs for each move at once, also while an earlier one is pending.
   */
  commitMove: undefined as ((move: ItemMoveDetail) => Promise<void> | void) | undefined,
  /** Attributes for a row, such as `data-task-id`. */
  rowAttrs: undefined as ((row: never) => Record<string, string | undefined>) | undefined,
  /** The `data-testid` of a row. */
  rowTestId: undefined as ((row: never) => string | undefined) | undefined,
  /** The selected rows: their ids, or `{ except, pending }` for all but those ids and ranks. It follows
   * the user; write it to select from code, which fires no event. A list of ids leaves out a selected row
   * that was not loaded yet: `selection-change` reports its rank in `pending`. */
  selection: undefined as VirtualListSelection | undefined,
  /** Changes to the keys of the grid: a preview key, other keys that select, a selection that stays when
   * the cursor moves. */
  keymap: undefined as GridKeymap | undefined,
  /** The widths of the columns, as `grid-template-columns`, without the selection column. Use widths
   * that do not depend on content, such as `minmax(0, 2fr)`. Default: columns of equal width. */
  gridTemplateColumns: undefined as string | undefined,
  /** What a screen reader hears when the cursor moves, from the 0-based rank and the row count. Default:
   * the `row` message. */
  announce: undefined as ((rank: number, count: number) => string) | undefined,
};

/** The events of both grid elements. */
export const gridEvents = {
  /** The user opened a row, with Enter or a click. */
  'row-activate': eventType<RowActivateDetail>(),
  /** The cursor moved to another row. */
  'cursor-change': eventType<CursorChangeDetail>(),
  /** Other rows are selected, or a selected row was loaded, moved or left the result. */
  'selection-change': eventType<SelectionChangeDetail>(),
  /** The user chose another value in a cell editor. */
  'edit-commit': eventType<EditCommitDetail>(),
  /** The user moved a row. Write the rows in the new order, or cancel the event to refuse the move. */
  'item-move': eventType<ItemMoveDetail>({ cancelable: true }),
  /** Other rows are in view, for a host that loads them as they are needed. */
  'window-change': eventType<WindowChangeDetail>(),
  /** The preview key opened or closed the preview of a row, or the preview shows another row. */
  'row-preview': eventType<RowPreviewDetail>(),
};

/** The options and callbacks of the factories `virtualList()` and `table()` that depend on the row. */
export interface GridRowOptions<Row, ColumnType extends VirtualListColumn<Row>> {
  readonly columns: ReadonlyArray<ColumnType>;
  readonly onCursorChange?: GridCallback<CursorChangeDetail<Row>>;
  readonly onEditCommit?: GridCallback<EditCommitDetail<Row>>;
  readonly onRowActivate?: GridCallback<RowActivateDetail<Row>>;
  readonly onRowPreview?: GridCallback<RowPreviewDetail<Row>>;
  readonly onSelectionChange?: GridCallback<SelectionChangeDetail<Row>>;
  readonly rowAttrs?: ((row: Row) => Record<string, string | undefined>) | undefined;
  readonly rowId: (row: Row) => string;
  readonly rowLabel?: ((row: Row) => string) | undefined;
  readonly rows: ReadonlyArray<Row | null>;
  readonly rowTestId?: ((row: Row) => string | undefined) | undefined;
}
type GridCallback<Detail> = ((detail: Detail, event: CustomEvent<Detail>) => void) | undefined;

/** The options object of a grid factory for rows of type `Row`. */
export type GridFactoryOptions<D, Row, ColumnType extends VirtualListColumn<Row>> = GridRowOptions<
  Row,
  ColumnType
> &
  Omit<FactoryOptions<D>, keyof GridRowOptions<Row, ColumnType>>;

/** What {@link GridView} reads from its element. */
export interface GridOptions<Row, ColumnType extends VirtualListColumn<Row>> {
  readonly announce: ((rank: number, count: number) => string) | undefined;
  readonly columns: ReadonlyArray<ColumnType> | undefined;
  readonly commitMove: ((move: ItemMoveDetail) => Promise<void> | void) | undefined;
  readonly count: number | undefined;
  readonly gridTemplateColumns: string | undefined;
  readonly keymap: GridKeymap | undefined;
  readonly messages: Partial<GridMessages> | undefined;
  readonly multiselectable: boolean;
  readonly overscan: number | undefined;
  readonly reorderColumn: boolean;
  readonly rowAttrs: ((row: Row) => Record<string, string | undefined>) | undefined;
  readonly rowHeight: number | string | undefined;
  readonly rowId: ((row: Row) => string) | undefined;
  readonly rowLabel: ((row: Row) => string) | undefined;
  readonly rows: ReadonlyArray<Row | null> | undefined;
  readonly rowTestId: ((row: Row) => string | undefined) | undefined;
  readonly selection: VirtualListSelection | undefined;
  readonly selectionColumn: boolean;
  readonly start: number;
  readonly testId: string | undefined; // parse-once-exempt: the text of a DOM attribute
  readonly viewportHeight: number | undefined;
}

/** The options one update shows, with the required ones there. */
interface Applied<Row, ColumnType extends VirtualListColumn<Row>> extends GridOptions<
  Row,
  ColumnType
> {
  readonly columns: ReadonlyArray<ColumnType>;
  readonly rowHeight: number | string;
  readonly rowId: (row: Row) => string;
  readonly rows: ReadonlyArray<Row | null>;
}

/** The list or table a {@link GridView} drives. */
export interface GridParts<Row> {
  apply(delta: ProjectionDelta<Row>): void;
  dispose(): void;
  readonly list: VirtualList<Row>;
}

/** What an element gives its {@link GridView}. */
export interface GridHost<
  Row,
  ColumnType extends VirtualListColumn<Row>,
  Parts extends GridParts<Row>,
> {
  /** Create the list or table on `options.container`. */
  create(options: VirtualListOptions<Row> & { readonly columns: ReadonlyArray<ColumnType> }): Parts;
  /** Fire the event `name` from the element. Returns false when it was cancelled. */
  emit(name: string, detail: unknown): boolean;
  /** The built-in text for a row, by 1-based position. */
  rowText(position: number, count: number): string;
  /** Store the selection the user made. */
  select(selection: VirtualListSelection): void;
  /** What the list or table reads only when it is created, beside what every grid does. */
  shape?(columns: ReadonlyArray<ColumnType>): unknown;
}

/** A control by the row and column it belongs to, which can have another place in the new list. */
interface HeldControl {
  readonly columnKey: string;
  readonly place: CellControl;
  readonly rowId: string; // parse-once-exempt: the consumer's own row id, as `rowId` returns it
}

/** Where the rows are in the result. */
function windowOf<Row, ColumnType extends VirtualListColumn<Row>>({
  count,
  rows,
  start,
}: Applied<Row, ColumnType>) {
  return { count: count ?? start + rows.length, rows: rows as Row[], start };
}

const resetTo = <Row, ColumnType extends VirtualListColumn<Row>>(
  options: Applied<Row, ColumnType>
): ProjectionDelta<Row> => ({ result: windowOf(options), kind: 'reset' });

/** The delta that takes the list from `before` to `next`, or `null` when they show the same. */
function deltaBetween<Row, ColumnType extends VirtualListColumn<Row>>(
  before: Applied<Row, ColumnType>,
  next: Applied<Row, ColumnType>
): ProjectionDelta<Row> | null {
  const { count, start } = windowOf(next);
  const old = windowOf(before);
  if (start === old.start && count === old.count) {
    if (next.rows === before.rows) return null;
    if (next.rows.length === before.rows.length) {
      const changes: Array<{ pos: number; row: Row | null }> = [];
      let moved = false;
      for (const [i, row] of next.rows.entries()) {
        const was = before.rows[i] ?? null;
        if (Object.is(was, row)) continue;
        if (was === null || row === null || before.rowId(was) !== next.rowId(row)) {
          moved = true;
          break;
        }
        changes.push({ pos: start + i, row });
      }
      if (!moved) return changes.length === 0 ? null : { changes, count, kind: 'patch' };
    }
  }
  return resetTo(next);
}

/** The list or table of one element. See the file header. */
export class GridView<
  Row,
  ColumnType extends VirtualListColumn<Row>,
  Parts extends GridParts<Row>,
> {
  /** What the element renders: the `role="grid"`. */
  public readonly container: HTMLElement;
  readonly #host: GridHost<Row, ColumnType, Parts>;
  /** The options the list shows. */
  #applied: Applied<Row, ColumnType> | null = null;
  /** The options of the update under way, or of the last one. */
  #next: Applied<Row, ColumnType> | null = null;
  #parts: Parts | null = null;
  /** The selection the list has, as the host wrote it or the user made it. */
  #selection: VirtualListSelection | undefined;
  /** Whether the update under way replaces the selection, so a report about the old one is void. */
  #replacesSelection = false;
  /** What the list was created from; see {@link #shapeOf}. */
  #shape = '';
  #snapshot: VirtualListSnapshot | undefined;
  /** The control that had focus when its list was destroyed, until the new one has rendered. */
  #heldControl: HeldControl | null = null;
  #scrollLeft = 0;
  /** Whether the element was moved, which drops the scroll position, and it is not put back yet. */
  #moved = false;
  // Read by the rendered cells, so that a new array renders them again.
  readonly #columns = signal<ReadonlyArray<ColumnType>>([]);
  readonly #messages = signal<Applied<Row, ColumnType>['messages']>(undefined);
  readonly #rowLabel = signal<Applied<Row, ColumnType>['rowLabel']>(undefined);
  readonly #rowAttrs = signal<Applied<Row, ColumnType>['rowAttrs']>(undefined);
  readonly #rowTestId = signal<Applied<Row, ColumnType>['rowTestId']>(undefined);

  public constructor(host: GridHost<Row, ColumnType, Parts>) {
    this.#host = host;
    const container = (this.container = document.createElement('div'));
    // The list makes it focusable, and undoes that when it is destroyed; with one of its own the grid
    // keeps focus while a list is replaced by another.
    container.tabIndex = 0;
    container.style.flex = '1 1 auto';
    container.style.minHeight = '0';
    container.addEventListener('scroll', this.#onScroll, { passive: true });
  }

  /** The list or table, while there is one. */
  public get parts(): Parts | null {
    return this.#parts;
  }

  /** Show the options of the element, named `label`. The element calls it after each render. Without the
   * container in the page, because a required option is gone, it forgets the user's place. */
  public update(options: GridOptions<Row, ColumnType>, label: string): void {
    const { container } = this;
    if (!container.isConnected) {
      this.#dispose();
      this.#applied = null;
      this.#snapshot = undefined;
      this.#selection = undefined;
      this.#scrollLeft = 0;
      return;
    }
    // A moved element updates first, and the list must not take the lost position for a scroll.
    if (this.#moved) this.restoreScroll();
    const next = (this.#next = {
      announce: options.announce,
      columns: options.columns!,
      commitMove: options.commitMove,
      count: options.count,
      gridTemplateColumns: options.gridTemplateColumns,
      keymap: options.keymap,
      messages: options.messages,
      multiselectable: options.multiselectable,
      overscan: options.overscan,
      reorderColumn: options.reorderColumn,
      rowAttrs: options.rowAttrs,
      rowHeight: options.rowHeight!,
      rowId: options.rowId!,
      rowLabel: options.rowLabel,
      rowTestId: options.rowTestId,
      rows: options.rows!,
      selection: options.selection,
      selectionColumn: options.selectionColumn,
      start: options.start,
      testId: options.testId,
      viewportHeight: options.viewportHeight,
    });
    const before = this.#applied;
    const shape = JSON.stringify(this.#shapeOf(next));
    const recreate = this.#parts === null || shape !== this.#shape;
    if (recreate) {
      this.#holdFocus();
      // A blur handler in the cell had the element show newer options.
      if (this.#next !== next) return;
    }
    // One flush, so no rendered row meets the new cell functions with its old data.
    batch(() => {
      if (recreate) this.#dispose();
      this.#columns.set(next.columns);
      this.#messages.set(next.messages);
      this.#rowLabel.set(next.rowLabel);
      this.#rowAttrs.set(next.rowAttrs);
      this.#rowTestId.set(next.rowTestId);
      this.#applied = next;
      const parts = (this.#parts ??= this.#host.create(this.#optionsFor(next)));
      // Before the new rows, so that a row that moves slides by the new height.
      if (!recreate && before?.rowHeight !== next.rowHeight) {
        parts.list.setRowHeight(next.rowHeight);
      }
      this.#shape = shape;
      container.setAttribute('aria-label', label);
      if (next.testId === undefined) delete container.dataset['testid'];
      else container.dataset['testid'] = next.testId;
      if (next.gridTemplateColumns === undefined)
        container.style.removeProperty('--sb-virtual-list-columns');
      else container.style.setProperty('--sb-virtual-list-columns', next.gridTemplateColumns);
      this.#replacesSelection = next.selection !== this.#selection;
      // A new list gets the rows its carried state belongs to first, so the state follows them.
      if (recreate && before !== null) parts.apply(resetTo(before));
      const delta = before === null ? resetTo(next) : deltaBetween(before, next);
      if (delta !== null) parts.apply(delta);
      // The rows were in the order of the new sort already.
      else if (next.rows !== before?.rows) awaitsSortedRows.delete(container);
      if (this.#replacesSelection) {
        this.#replacesSelection = false;
        this.#selection = next.selection;
        parts.list.setSelection(next.selection ?? []);
      }
    });
    if (recreate) {
      this.restoreScroll();
      // The new list asks for the window of its rows on a scroll, and Chromium reports none when the
      // position is again what the last frame had. A first list has no position to restore.
      if (before !== null) container.dispatchEvent(new Event('scroll'));
    }
  }

  /** The element left the document. A move disconnects and connects again in one go; only an element
   * that stays out lets go. */
  public disconnected(): void {
    this.#moved = true;
    queueMicrotask(() => {
      if (!this.container.isConnected) this.#dispose();
    });
  }

  /** Put the scroll position back, which the browser drops when an element is moved. */
  public restoreScroll(): void {
    const { container } = this;
    this.#moved = false;
    scrollPositionOf(container)?.restore();
    container.scrollLeft = this.#scrollLeft;
  }

  #shapeOf(options: Applied<Row, ColumnType>): unknown[] {
    const { columns, keymap, multiselectable, overscan, viewportHeight } = options;
    return [
      overscan,
      viewportHeight,
      multiselectable,
      options.selectionColumn,
      options.reorderColumn,
      columns.map((column) => [
        column.key,
        column.header,
        column.edit !== undefined,
        column.pinned === true,
      ]),
      keymap && [keymap.keepSelection, keymap.preview?.key, keymap.toggleSelection],
      this.#host.shape?.(columns),
    ];
  }

  /** The keys of the columns as the list shows them: its own, which it puts where they belong, and `columns`. */
  #columnKeys({ columns }: Applied<Row, ColumnType>): string[] {
    const keys = columns.map(({ key }) => key);
    const own = [REORDER_COLUMN_KEY, SELECTION_COLUMN_KEY];
    return [...this.container.querySelectorAll('[role="columnheader"]')].map(
      ({ classList }) => own.find((key) => classList.contains(key)) ?? keys.shift()!
    );
  }

  /** The column at `index`, as the list keeps it: it reads the current options' column. */
  #column(index: number, column: ColumnType): ColumnType {
    const columns = this.#columns;
    const current = (): ColumnType => columns()[index] ?? column;
    return {
      ...column,
      cell: (row: Row) => current().cell(row),
      ...(column.edit && {
        edit: {
          get options() {
            return (current().edit ?? column.edit!).options;
          },
          value: (row: Row) => (current().edit ?? column.edit!).value(row),
        },
      }),
    };
  }

  /**
   * Before the rows go, move focus from a cell to the grid, which stays, and remember the control.
   * {@link #returnFocus} runs in a microtask, since the new rows are not there yet when the
   * options were written inside a `batch()`, as in any template event handler.
   */
  #holdFocus(): void {
    const { container } = this;
    const before = this.#applied;
    if (this.#parts === null || before === null) return;
    this.#parts.list.cancelEdit(); // gives focus back to the grid itself
    const focused = focusedIn(container);
    if (focused === null || focused === container || !container.contains(focused)) return;
    const place = locateControl(container, focused);
    const row = place && before.rows[place.rank - before.start];
    if (place && row) {
      const columnKey = this.#columnKeys(before)[place.column]!;
      this.#heldControl = { columnKey, place, rowId: before.rowId(row) };
      queueMicrotask(this.#returnFocus);
    }
    container.focus({ preventScroll: true });
  }

  /** Focus the held control's counterpart, unless focus has left the grid since. */
  readonly #returnFocus = (): void => {
    const held = this.#heldControl;
    this.#heldControl = null;
    const applied = this.#applied;
    const { container } = this;
    if (held === null || applied === null || this.#parts === null) return;
    if (focusedIn(container) !== container) return;
    const { rowId, rows, start } = applied;
    const at = rows.findIndex((row) => row !== null && rowId(row) === held.rowId);
    const column = this.#columnKeys(applied).indexOf(held.columnKey);
    if (at === -1 || column === -1) return;
    focusControl(container, { ...held.place, column, rank: start + at });
  };

  /** The options the list keeps for its whole life; every function reads the current options. */
  #optionsFor({
    columns,
    keymap,
    multiselectable,
    overscan,
    reorderColumn,
    rowHeight,
    selectionColumn,
    viewportHeight,
  }: Applied<Row, ColumnType>): VirtualListOptions<Row> & {
    readonly columns: ReadonlyArray<ColumnType>;
  } {
    const host = this.#host;
    const current = (): Applied<Row, ColumnType> => this.#applied!;
    const messages = this.#messages;
    return {
      announce: (rank, count) => current().announce?.(rank, count) ?? host.rowText(rank + 1, count),
      columns: columns.map((column, index) => this.#column(index, column)),
      container: this.container,
      get messages() {
        return messages();
      },
      multiselectable,
      onRowActivate: (rank, row) =>
        host.emit('row-activate', { rank, row } satisfies RowActivateDetail<Row>),
      onEditCommit: (commit) => host.emit('edit-commit', commit satisfies EditCommitDetail<Row>),
      onItemMove: (move) => (host.emit('item-move', move) ? current().commitMove?.(move) : false),
      onCursorChange: (rank, row) =>
        host.emit('cursor-change', { rank, row } satisfies CursorChangeDetail<Row>),
      onSelectionChange: (ranks, rows, ids = [], all, pending) => {
        if (this.#replacesSelection) return;
        this.#selection = all ?? ids;
        host.select(this.#selection);
        host.emit('selection-change', {
          ids,
          pending,
          ranks,
          rows,
          ...(all && { all }),
        } satisfies SelectionChangeDetail<Row>);
      },
      onWindowChange: (start, end) =>
        host.emit('window-change', { end, start } satisfies WindowChangeDetail),
      rowAttrs: (row) => this.#rowAttrs()?.(row) ?? {},
      rowHeight,
      rowId: (row) => current().rowId(row),
      rowLabel: (row) => this.#rowLabel()?.(row) ?? '',
      rowTestId: (row) => this.#rowTestId()?.(row),
      reorderColumn,
      selectionColumn,
      ...(keymap && { keymap: this.#keymap(keymap) }),
      ...(overscan !== undefined && { overscan }),
      ...(this.#snapshot && { restore: this.#snapshot }),
      ...(viewportHeight !== undefined && { viewportHeight }),
    };
  }

  #keymap({ preview, ...keymap }: GridKeymap): VirtualListKeymap<Row> {
    return {
      ...keymap,
      ...(preview && {
        preview: {
          key: preview.key,
          onPreview: (rank, row, open) =>
            this.#host.emit('row-preview', { open, rank, row } satisfies RowPreviewDetail<Row>),
        },
      }),
    };
  }

  #dispose(): void {
    const parts = this.#parts;
    if (parts === null) return;
    this.#onScroll(); // a scroll whose event has not been delivered yet
    parts.list.cancelEdit();
    this.#snapshot = parts.list.snapshot();
    this.#parts = null;
    parts.dispose();
  }

  readonly #onScroll = (): void => {
    const { container } = this;
    // Leaving the document resets the position; that is not the user's scroll.
    if (!container.isConnected || this.#parts === null) return;
    this.#scrollLeft = container.scrollLeft;
  };
}

// The events both grid elements fire.
declare global {
  interface HTMLElementEventMap {
    'cursor-change': CustomEvent<CursorChangeDetail>;
    'edit-commit': CustomEvent<EditCommitDetail>;
    'row-activate': CustomEvent<RowActivateDetail>;
    'row-preview': CustomEvent<RowPreviewDetail>;
    'selection-change': CustomEvent<SelectionChangeDetail>;
    'window-change': CustomEvent<WindowChangeDetail>;
  }
}
