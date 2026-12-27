// `<sb-virtual-list>`: `createVirtualList` as an element, and `GridElement`, the base it shares with
// `<sb-table>` (table-element.ts). A page or framework that cannot call the factory at the right moment
// (it needs a container that is already in the document) assigns one `configuration` instead. Design
// reasoning: packages/view/DESIGN.md, `virtual-list-element.ts`.
//
// How an assignment becomes an update:
//   - The list is created once and handed stable options that read the current configuration, so new
//     callbacks, formatters and cell functions never need a new list. Rendered rows run their cell
//     functions again only when the `columns` array (or `rowAttrs`/`rowTestId`) is a new one.
//   - `rows`, `start` and `count` are compared with the previous assignment. Nothing changed: nothing is
//     applied. Rows edited in place at their rank: a patch. Anything else: a reset, which `rowId` turns
//     into moves, so the cursor, active cell, selection, open editor and scroll position all follow.
//   - What the list reads once (row height, overscan, the set of columns, the keymap's shape) is
//     compared too; a change creates the list again on the same container, with its state carried over.
//     Focus in a cell goes to the same control of the new cell, or to the grid when there is none.
//   - `selection` (and `<sb-table>`'s `sort`) are applied when they differ from the previous
//     assignment, so a host that renders again before it stored the user's choice does not undo it.
//
// Rules:
//   - The tag is a flex column and the grid the element makes inside it fills it, so the host sizes the
//     tag. Without a height every row renders, as in `createVirtualList`.
//   - Everything inside the tag is the element's (ADR-0017). A cell that returns a DOM node leaves
//     that node's content to the host.
//   - Each callback has an event with the same data, dispatched right after it. None fires for what a
//     `configuration` itself changed, other than what the list reports after new rows (a selected row
//     that is gone, a preview that shows another row).
//   - A move in the document keeps the list. One that stays out is destroyed, with its observers,
//     listeners and row effects, and created again on reconnect with its state.
import { batch, signal } from './signals.js';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { setDefaultDisplay } from './default-display.js';
import { defineElement, tag as resolveTag } from './define-element.js';
import { HTMLElementBase } from './html-element-base.js';
import { type GridMessages, InstanceMessages, type MessageSource } from './messages.js';
import { upgradeProperties } from './upgrade-properties.js';
import {
  type Column,
  createVirtualList,
  type EditCommit,
  type VirtualList,
  type VirtualListKeymap,
  type VirtualListOptions,
  type VirtualListSelection,
  type VirtualListSnapshot,
} from './virtual-list.js';
import { type CellControl, focusControl, focusedIn, locateControl } from './vlist-cells.js';
import { gridText } from './vlist-state.js';

/** The `keymap` of `<sb-virtual-list>` and `<sb-table>`: {@link VirtualListKeymap}, whose preview needs
 * no callback, since the element also dispatches `row-preview`. */
export interface GridKeymap<Row> extends Omit<VirtualListKeymap<Row>, 'preview'> {
  readonly preview?: Pick<NonNullable<VirtualListKeymap<Row>['preview']>, 'key'> &
    Partial<NonNullable<VirtualListKeymap<Row>['preview']>>;
}

/** What `<sb-virtual-list>` and `<sb-table>` take in common. */
export interface GridConfiguration<Row> extends Pick<
  VirtualListOptions<Row>,
  | 'announce'
  | 'onActivate'
  | 'onEditCommit'
  | 'onSelect'
  | 'onSelectionChange'
  | 'onWindowChange'
  | 'overscan'
  | 'rowAttrs'
  | 'rowTestId'
  | 'viewportHeight'
> {
  /** How many rows the whole result has. Default: `start` plus the rows given. */
  readonly count?: number;
  readonly keymap?: GridKeymap<Row>;
  /**
   * Whether more than one row can be selected. It matters only with a `keymap`, where the default is
   * whether there is an `onSelectionChange`; set it when you listen for `selection-change` instead.
   */
  readonly multiselectable?: boolean;
  readonly rowHeight: number;
  /** The id of a row, which stays the same when the row changes or moves. The cursor, the selection
   * and an open editor follow it from one assignment of `rows` to the next. */
  readonly rowId: (row: Row) => string;
  /**
   * The rows, in order: all of them, or a window of a larger result with `start` and `count`. `null`
   * holds the place of a row that is not loaded. Pass a new array to change them; the same array
   * again is taken as unchanged.
   */
  readonly rows: ReadonlyArray<Row | null>;
  /**
   * The selected rows, when the host owns the selection: what `selection-change` reports as
   * `all ?? ids`. Omit it to leave the selection to the user. It is applied when it differs from the
   * previous configuration's.
   */
  readonly selection?: VirtualListSelection;
  /** The rank of the first of `rows` in the whole result. Default `0`. */
  readonly start?: number;
}

/** Configuration for `<sb-virtual-list>`. */
export interface VirtualListConfiguration<Row> extends GridConfiguration<Row> {
  /** The columns. Rendered cells run again when this is a new array, so keep it across renders when
   * nothing in it changed. */
  readonly columns: ReadonlyArray<Column<Row>>;
  /** The accessible name of the grid. */
  readonly label: string;
}

/** Detail of `row-activate`: the arguments of `onActivate`. */
export interface RowActivateDetail<Row = unknown> {
  readonly rank: number;
  readonly row: Row | null;
}

/** Detail of `cursor-change`: the arguments of `onSelect`. */
export interface CursorChangeDetail<Row = unknown> {
  readonly rank: number;
  readonly row: Row | null;
}

/** Detail of `selection-change`: the arguments of `onSelectionChange`. */
export interface SelectionChangeDetail<Row = unknown> {
  /** Set after a select-all: every row of the result but these is selected. */
  readonly all?: { readonly except: readonly string[] };
  /** The ids of the selected rows; after a select-all, only of those in the current window. */
  readonly ids: readonly string[];
  readonly ranks: readonly number[];
  readonly rows: ReadonlyArray<Row | null>;
}

/** Detail of `edit-commit`: the argument of `onEditCommit`. */
export type EditCommitDetail<Row = unknown> = Readonly<EditCommit<Row>>;

/** Detail of `window-change`: the arguments of `onWindowChange`. */
export interface WindowChangeDetail {
  readonly end: number;
  readonly start: number;
}

/** Detail of `row-preview`: the arguments of the keymap's `onPreview`. */
export interface RowPreviewDetail<Row = unknown> {
  readonly open: boolean;
  readonly rank: number;
  readonly row: Row | null;
}

/** The list or table a {@link GridElement} drives. */
export interface GridParts<Row> {
  apply(delta: ProjectionDelta<Row>): void;
  destroy(): void;
  readonly list: VirtualList<Row>;
}

/** A control by the row and column it belongs to, which can have another place in the new list. */
interface HeldControl {
  readonly columnKey: string;
  readonly place: CellControl;
  readonly rowId: string; // parse-once-exempt: the consumer's own row id, as `rowId` returns it
}

/** Where `configuration.rows` are in the result. */
function windowOf<Row>({ count, rows, start = 0 }: GridConfiguration<Row>) {
  return { count: count ?? start + rows.length, rows: rows as Row[], start };
}

const resetTo = <Row>(configuration: GridConfiguration<Row>): ProjectionDelta<Row> => ({
  result: windowOf(configuration),
  type: 'reset',
});

/** The delta that takes the list from `before` to `next`, or `null` when they show the same. */
function deltaBetween<Row>(
  before: GridConfiguration<Row>,
  next: GridConfiguration<Row>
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
      if (!moved) return changes.length === 0 ? null : { changes, count, type: 'patch' };
    }
  }
  return resetTo(next);
}

/** The base of `<sb-virtual-list>` and `<sb-table>`. See the file header. */
export abstract class GridElement<
  Row,
  ColumnType extends Column<Row>,
  Configuration extends GridConfiguration<Row> & { readonly columns: ReadonlyArray<ColumnType> },
  Parts extends GridParts<Row> = GridParts<Row>,
  Messages extends GridMessages = GridMessages,
> extends HTMLElementBase {
  readonly #messages = new InstanceMessages<Messages>(this.messageSource, () => {
    if (this.isConnected) this.#update();
  });
  #configuration: Configuration | null = null;
  /** The configuration the list shows. */
  #applied: Configuration | null = null;
  #parts: Parts | null = null;
  #container: HTMLElement | null = null;
  /** What the list was created from; see {@link shape}. */
  #shape = '';
  #snapshot: VirtualListSnapshot | undefined;
  /** The control that had focus when its list was destroyed, until the new one has rendered. */
  #heldControl: HeldControl | null = null;
  #scrollLeft = 0;
  #scrollTop = 0;
  // Read by the rendered cells, so that a new array renders them again.
  readonly #columns = signal<ReadonlyArray<ColumnType>>([]);
  readonly #rowAttrs = signal<GridConfiguration<Row>['rowAttrs']>(undefined);
  readonly #rowTestId = signal<GridConfiguration<Row>['rowTestId']>(undefined);

  /** Overrides the built-in text for this element. */
  public get messages(): Partial<Messages> | undefined {
    return this.#messages.override;
  }

  public set messages(messages: Partial<Messages> | undefined) {
    this.#messages.override = messages;
  }

  /** Where the built-in text comes from. Read once, by the constructor. */
  protected get messageSource(): MessageSource<Messages> {
    return gridText as MessageSource<GridMessages> as MessageSource<Messages>;
  }

  /** Create the list or table on `options.container`. */
  protected abstract create(
    options: VirtualListOptions<Row> & { readonly columns: ReadonlyArray<ColumnType> },
    configuration: Configuration
  ): Parts;

  /** The accessible name of the grid. */
  protected abstract gridLabel(configuration: Configuration): string;

  /** Bring what only the subclass knows in line with `next`. */
  protected updateParts(
    _parts: Parts,
    _container: HTMLElement,
    _next: Configuration,
    _before: Configuration | null
  ): void {}

  /** What the list reads only when it is created, as a string to compare. */
  protected shape(configuration: Configuration): unknown[] {
    const { columns, keymap, overscan, rowHeight, viewportHeight } = configuration;
    return [
      rowHeight,
      overscan,
      viewportHeight,
      columns.map((column) => [column.key, column.header, column.edit !== undefined]),
      keymap && [
        keymap.keepSelection,
        keymap.preview?.key,
        keymap.toggleSelection,
        this.#multiselectable(configuration),
      ],
    ];
  }

  /** The column at `index`, as the list keeps it: it reads the current configuration's column. */
  protected column(index: number, column: ColumnType): ColumnType {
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

  public set configuration(configuration: Configuration | null | undefined) {
    this.#configuration = configuration ?? null;
    // `null` forgets the state at once, so a configuration set after it starts anew in any case.
    if (this.isConnected || this.#configuration === null) this.#update();
  }

  public get configuration(): Configuration | null {
    return this.#configuration;
  }

  public connectedCallback(): void {
    setDefaultDisplay(this, 'flex');
    this.style.flexDirection = 'column';
    this.#messages.connect();
    upgradeProperties(this, ['messages', 'configuration']);
    this.#update();
    // The browser drops the scroll position of what leaves the document.
    this.#restoreScroll();
  }

  public disconnectedCallback(): void {
    this.#messages.disconnect();
    // A move disconnects and connects again in one go; only an element that stays out lets go.
    queueMicrotask(() => {
      if (!this.isConnected) this.#destroy();
    });
  }

  /** Focus the grid. */
  public override focus(options?: FocusOptions): void {
    this.#container?.focus(options);
  }

  /** Take focus from the grid. */
  public override blur(): void {
    this.#container?.blur();
  }

  /** Move the cursor to the row at `rank` and scroll it into view, as the arrow keys do. */
  public selectIndex(rank: number): void {
    this.#parts?.list.selectIndex(rank);
  }

  /** Open the editor of the cursor row: of column `columnKey`, else of the active or first editable
   * cell. */
  public beginEdit(columnKey?: string): void {
    this.#parts?.list.beginEdit(columnKey);
  }

  /** Close the open row preview, when the host dismissed what it showed for it. */
  public closePreview(): void {
    this.#parts?.list.closePreview();
  }

  #multiselectable({ keymap, multiselectable, onSelectionChange }: Configuration): boolean {
    return keymap === undefined || (multiselectable ?? onSelectionChange !== undefined);
  }

  #update(): void {
    const next = this.#configuration;
    if (next === null) {
      this.#destroy();
      this.#container?.remove();
      this.#container = null;
      this.#applied = null;
      this.#snapshot = undefined;
      this.#scrollTop = 0;
      this.#scrollLeft = 0;
      return;
    }
    const before = this.#applied;
    const shape = JSON.stringify(this.shape(next));
    const recreate = this.#parts === null || shape !== this.#shape;
    if (recreate) {
      this.#holdFocus();
      // A blur handler in the cell set a newer configuration, which is already shown.
      if (this.#configuration !== next) return;
    }
    // One flush, so no rendered row meets the new cell functions with its old data.
    batch(() => {
      if (recreate) this.#destroy();
      this.#columns.set(next.columns);
      this.#rowAttrs.set(next.rowAttrs);
      this.#rowTestId.set(next.rowTestId);
      this.#applied = next;
      const container = (this.#container ??= this.#createContainer());
      const parts = (this.#parts ??= this.create(this.#options(next, container), next));
      this.#shape = shape;
      container.setAttribute('aria-label', this.gridLabel(next));
      this.updateParts(parts, container, next, before);
      // A new list gets the rows its carried state belongs to first, so the state follows them.
      if (recreate && before !== null) parts.apply(resetTo(before));
      const delta = before === null ? resetTo(next) : deltaBetween(before, next);
      if (delta !== null) parts.apply(delta);
      if (
        next.selection !== undefined &&
        JSON.stringify(next.selection) !== JSON.stringify(before?.selection)
      ) {
        parts.list.setSelection(next.selection);
      }
    });
    if (recreate) this.#restoreScroll();
  }

  /**
   * Before the rows go, move focus from a cell to the grid, which stays, and remember the control.
   * {@link #returnFocus} runs in a microtask, since the new rows are not there yet when the
   * configuration was set inside a `batch()`, as in any template event handler.
   */
  #holdFocus(): void {
    const container = this.#container;
    const before = this.#applied;
    if (this.#parts === null || container === null || before === null) return;
    this.#parts.list.cancelEdit(); // gives focus back to the grid itself
    const focused = focusedIn(container);
    if (focused === null || focused === container || !container.contains(focused)) return;
    const place = locateControl(container, focused);
    const row = place && before.rows[place.rank - (before.start ?? 0)];
    if (place && row) {
      const { key: columnKey } = before.columns[place.column]!;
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
    const container = this.#container;
    if (held === null || applied === null || container === null || this.#parts === null) return;
    if (focusedIn(container) !== container) return;
    const { columns, rowId, rows, start = 0 } = applied;
    const at = rows.findIndex((row) => row !== null && rowId(row) === held.rowId);
    const column = columns.findIndex(({ key }) => key === held.columnKey);
    if (at === -1 || column === -1) return;
    // The list renders the rows at the restored scroll position on its scroll event, which is later.
    this.#parts.apply(resetTo(applied));
    focusControl(container, { ...held.place, column, rank: start + at });
  };

  #createContainer(): HTMLElement {
    const container = document.createElement('div');
    // The list makes it focusable, and undoes that when it is destroyed; with one of its own the grid
    // keeps focus while a list is replaced by another.
    container.tabIndex = 0;
    container.style.flex = '1 1 auto';
    container.style.minHeight = '0';
    container.addEventListener('scroll', this.#onScroll, { passive: true });
    this.append(container);
    return container;
  }

  /** The options the list keeps for its whole life; every function reads the current configuration. */
  #options(
    configuration: Configuration,
    container: HTMLElement
  ): VirtualListOptions<Row> & { readonly columns: ReadonlyArray<ColumnType> } {
    const { keymap, overscan, rowHeight, viewportHeight } = configuration;
    const current = (): Configuration => this.#applied!;
    const announce = (rank: number, count: number): string =>
      current().announce?.(rank, count) ?? this.#messages.text.row(rank + 1, count);
    return {
      announce,
      columns: configuration.columns.map((column, index) => this.column(index, column)),
      container,
      onActivate: (rank, row) => {
        current().onActivate?.(rank, row);
        this.dispatchEvent(
          new CustomEvent<RowActivateDetail<Row>>('row-activate', {
            bubbles: true,
            composed: true,
            detail: { rank, row },
          })
        );
      },
      onEditCommit: (commit) => {
        current().onEditCommit?.(commit);
        this.dispatchEvent(
          new CustomEvent<EditCommitDetail<Row>>('edit-commit', {
            bubbles: true,
            composed: true,
            detail: commit,
          })
        );
      },
      onSelect: (rank, row) => {
        current().onSelect?.(rank, row);
        this.dispatchEvent(
          new CustomEvent<CursorChangeDetail<Row>>('cursor-change', {
            bubbles: true,
            composed: true,
            detail: { rank, row },
          })
        );
      },
      onWindowChange: (start, end) => {
        current().onWindowChange?.(start, end);
        this.dispatchEvent(
          new CustomEvent<WindowChangeDetail>('window-change', {
            bubbles: true,
            composed: true,
            detail: { end, start },
          })
        );
      },
      rowAttrs: (row) => this.#rowAttrs()?.(row) ?? {},
      rowHeight,
      rowId: (row) => current().rowId(row),
      rowTestId: (row) => this.#rowTestId()?.(row),
      ...(this.#multiselectable(configuration) && {
        onSelectionChange: (ranks, rows, ids = [], all) => {
          current().onSelectionChange?.(ranks, rows, ids, all);
          this.dispatchEvent(
            new CustomEvent<SelectionChangeDetail<Row>>('selection-change', {
              bubbles: true,
              composed: true,
              detail: { ids, ranks, rows, ...(all && { all }) },
            })
          );
        },
      }),
      ...(keymap && { keymap: this.#keymap(keymap) }),
      ...(overscan !== undefined && { overscan }),
      ...(this.#snapshot && { restore: this.#snapshot }),
      ...(viewportHeight !== undefined && { viewportHeight }),
    };
  }

  #keymap({ preview, ...keymap }: GridKeymap<Row>): VirtualListKeymap<Row> {
    return {
      ...keymap,
      ...(preview && {
        preview: {
          key: preview.key,
          onPreview: (rank, row, open) => {
            this.#applied?.keymap?.preview?.onPreview?.(rank, row, open);
            this.dispatchEvent(
              new CustomEvent<RowPreviewDetail<Row>>('row-preview', {
                bubbles: true,
                composed: true,
                detail: { open, rank, row },
              })
            );
          },
        },
      }),
    };
  }

  #destroy(): void {
    const parts = this.#parts;
    if (parts === null) return;
    this.#onScroll(); // a scroll whose event has not been delivered yet
    parts.list.cancelEdit();
    this.#snapshot = parts.list.snapshot();
    this.#parts = null;
    parts.destroy();
  }

  readonly #onScroll = (): void => {
    const container = this.#container;
    // Leaving the document resets the position; that is not the user's scroll.
    if (container === null || !this.isConnected || this.#parts === null) return;
    this.#scrollTop = container.scrollTop;
    this.#scrollLeft = container.scrollLeft;
  };

  #restoreScroll(): void {
    const container = this.#container;
    if (container === null) return;
    // Setting them also notifies `#onScroll`, so read both first.
    const [top, left] = [this.#scrollTop, this.#scrollLeft];
    container.scrollTop = top;
    container.scrollLeft = left;
  }
}

/**
 * `<sb-virtual-list>`: {@link createVirtualList} as an element, for a page or framework that has no
 * lit-html. Give the tag a height, then set `configuration`; set a new one whenever the rows, columns
 * or selection change. Each callback in it is paired with an event: `row-activate`, `cursor-change`,
 * `selection-change`, `edit-commit`, `window-change` and `row-preview`.
 */
export class VirtualListElement<Row = unknown> extends GridElement<
  Row,
  Column<Row>,
  VirtualListConfiguration<Row>
> {
  protected create(options: VirtualListOptions<Row>): GridParts<Row> {
    const list = createVirtualList(options);
    return { apply: (delta) => list.apply(delta), destroy: () => list.destroy(), list };
  }

  protected gridLabel(configuration: VirtualListConfiguration<Row>): string {
    return configuration.label;
  }
}

/** StateBloom's default tag for the virtual list (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag
 * to {@link defineVirtualList} to register under another. */
export const VIRTUAL_LIST_DEFAULT_TAG = 'sb-virtual-list';

/**
 * Register {@link VirtualListElement} under `tag` (default {@link VIRTUAL_LIST_DEFAULT_TAG}).
 * Registration is caller-invoked, so importing this module has no side effect, and idempotent via
 * `defineElement`.
 */
export function defineVirtualList(tag: `${string}-${string}` = resolveTag('virtual-list')): void {
  defineElement(tag, VirtualListElement);
}

// The default-prefix tag (see `accordion.ts`) and the events both grid elements dispatch.
declare global {
  interface HTMLElementEventMap {
    'cursor-change': CustomEvent<CursorChangeDetail>;
    'edit-commit': CustomEvent<EditCommitDetail>;
    'row-activate': CustomEvent<RowActivateDetail>;
    'row-preview': CustomEvent<RowPreviewDetail>;
    'selection-change': CustomEvent<SelectionChangeDetail>;
    'window-change': CustomEvent<WindowChangeDetail>;
  }
  interface HTMLElementTagNameMap {
    // The row type is the page's: annotate the variable (`const list: VirtualListElement<Task>`).
    // oxlint-disable-next-line typescript/no-explicit-any -- `unknown` would refuse every typed `rowId`
    'sb-virtual-list': VirtualListElement<any>;
  }
}
