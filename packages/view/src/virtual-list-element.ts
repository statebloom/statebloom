// `<sb-virtual-list>`: `createVirtualList` as an element, for a page or framework that cannot call the
// function at the right moment: it needs a container that is already in the document. The options and
// how they are applied are shared with `<sb-table>`; see grid-view.ts.
import type { TemplateResult } from 'lit-html';
import { declaredElement, emitDeclared } from './declared-element.js';
import { setDefaultDisplay } from './default-display.js';
import { defineElement, tag as resolveTag } from './define-element.js';
import { declareElement } from './element-declaration.js';
import { elementFactory } from './element-factory.js';
import {
  gridEvents,
  type GridFactoryOptions,
  type GridParts,
  gridProperties,
  gridProps,
  GridView,
} from './grid-view.js';
import { type VirtualListColumn, createVirtualList, type VirtualList } from './virtual-list.js';
import { gridText } from './virtual-list-state.js';

/** What `<sb-virtual-list>` takes. */
export const virtualListDeclaration = /* @__PURE__ */ declareElement({
  props: {
    /** The accessible name of the grid. */
    label: { type: 'string' },
    ...gridProps,
  },
  properties: {
    /** The columns. Rendered cells run again when this is a new array, so keep it across renders when
     * nothing in it changed. */
    columns: undefined as ReadonlyArray<VirtualListColumn<never>> | undefined,
    ...gridProperties,
  },
  events: { ...gridEvents },
  messages: gridText,
  names: '[role="grid"]',
  required: ['label', 'rowHeight', 'columns', 'rows', 'rowId'],
});

/**
 * `<sb-virtual-list>`: a list of any length that renders only the rows in view. Give the tag a height, a
 * `label` and a `row-height`, and set `columns`, `rows` and `rowId`. Write `rows` again whenever they
 * change; the cursor, the selection and the scroll position stay with their rows.
 */
export class VirtualListElement<Row = unknown>
  extends /* @__PURE__ */ declaredElement(virtualListDeclaration)
{
  declare columns: ReadonlyArray<VirtualListColumn<Row>> | undefined;
  declare rowAttrs: ((row: Row) => Record<string, string | undefined>) | undefined;
  declare rowId: ((row: Row) => string) | undefined;
  declare rowLabel: ((row: Row) => string) | undefined;
  declare rows: ReadonlyArray<Row | null> | undefined;
  declare rowTestId: ((row: Row) => string | undefined) | undefined;
  #grid: GridView<Row, VirtualListColumn<Row>, GridParts<Row>> | undefined;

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
    this.#grid ??= new GridView<Row, VirtualListColumn<Row>, GridParts<Row>>({
      create: (options) => {
        const list = createVirtualList(options);
        return { apply: (delta) => list.apply(delta), dispose: () => list.dispose(), list };
      },
      emit: (name, detail) => emitDeclared(this, virtualListDeclaration, name, detail),
      rowText: (position, count) => this.text.row(position, count),
      select: (selection) => (this.selection = selection),
    });
    return this.#grid.container;
  }

  protected override updated(): void {
    this.#grid?.update(this, this.label ?? '');
  }
}

/** The options of {@link virtualList}. */
export type VirtualListFactoryOptions<Row> = GridFactoryOptions<
  typeof virtualListDeclaration,
  Row,
  VirtualListColumn<Row>
>;
const create = /* @__PURE__ */ elementFactory(VirtualListElement, 'virtual-list');

/**
 * `<sb-virtual-list>` for a lit template:
 *
 * ```ts
 * virtualList({ columns, label: 'Tasks', rowHeight: 'calc(1lh + 0.75rem)', rowId: (task) => task.id, rows: tasks() });
 * ```
 */
export function virtualList<Row>(options: VirtualListFactoryOptions<Row>): TemplateResult {
  return create(options as Parameters<typeof create>[0]);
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

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    // The row type is the page's: annotate the variable (`const list: VirtualListElement<Task>`).
    // oxlint-disable-next-line typescript/no-explicit-any -- `unknown` would refuse every typed `rowId`
    'sb-virtual-list': VirtualListElement<any>;
  }
}
