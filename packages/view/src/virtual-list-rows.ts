// The recycled row pool of `createVirtualList`: the row and inline-editor templates, one
// fine-grained render effect per pooled host, the window render that assigns rows to hosts, and the
// re-rank slide over those hosts.
import { html, nothing } from 'lit-html';
import { type ChildPart, Directive, directive } from 'lit-html/directive.js';
import { ifDefined } from 'lit-html/directives/if-defined.js';
import { TOO_MANY_CELLS } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { prefersReducedMotion } from './environment.js';
import { MOTION_DURATION_BASE, MOTION_EASE_STANDARD } from './motion-tokens.js';
// The package's own batching `render()` wrapper, not lit-html's raw export, so each row's per-row
// render effect gets the same auto-batched `@event=` handlers every consumer does.
import { processValue, render } from './render.js';
import { repeat } from './repeat.js';
import { setCheckedAttribute } from './script-sinks.js';
import { batch, computed, effect, signal, unowned } from './signals.js';
import { releaseCell, reserveEdge } from './virtual-list-cells.js';
import { followColumns, rowColumns } from './virtual-list-columns.js';
import { cancelEdit, commitEdit, endEdit, leaveEditor } from './virtual-list-editing.js';
import {
  isSelectionEmpty,
  selectionHas,
  shownStep,
  type WindowIdentity,
  windowIdentity,
} from './virtual-list-identity.js';
import { computeRenderRange, offsetAt, type VisibleRange } from './virtual-list-layout.js';
import { styleProperties, type StyleProperties } from './style-properties.js';
import { CELL_STYLE, layoutGridRow, PRESSABLE_CLASS } from './virtual-list-scaffold.js';
import { columnOf } from './virtual-list-shown.js';
import {
  cellDomId,
  coveredHeight,
  emitWindow,
  gridTag,
  isRendered,
  placeHeader,
  rowAt,
  readViewport,
  stickHeader,
  syncCursorReference,
  type PoolEntry,
  type Viewport,
  type VirtualListState,
} from './virtual-list-state.js';
import type { VirtualListColumn } from './virtual-list-types.js';

/** The base motion token (`--transition-duration-base`, `--ease-standard`) as Web Animations
 * timing. */
const SLIDE_TIMING: KeyframeAnimationOptions = {
  duration: MOTION_DURATION_BASE * 1000,
  easing: `cubic-bezier(${MOTION_EASE_STANDARD.join(', ')})`,
};

/**
 * Inline `<select>` editor for an editable cell; commits on Enter/blur, cancels on Escape.
 * `change` is deliberately unhandled: on Windows/Linux a closed, focused `<select>` fires
 * `change` per arrow keystroke (no popup involved), so treating it as a commit would close the
 * editor after the very first arrow press. The browser already reflects the live
 * selection on the element itself, so Enter/blur simply read `e.target.value` at commit time.
 */
function editorTemplate<Row>(
  s: VirtualListState<Row>,
  c: VirtualListColumn<Row>,
  row: Row,
  rank: number,
  colIndex: number,
  style: StyleProperties
) {
  const editor = c.edit;
  if (!editor) return nothing;
  // A draft carried across an identity remap wins over the row's committed value.
  const current = s.editDraft ?? editor.value(row);
  // Guards blur so a blur fired by our own endEdit() (moving focus back to the grid on
  // Enter/Escape) never re-commits a cell whose edit has already closed.
  const isActiveEdit = (): boolean => {
    const e = s.editing.peek();
    return e !== null && e.rank === rank && e.columnKey === c.key;
  };
  const onBlur = (e: FocusEvent): void => {
    if (!isActiveEdit()) return;
    // Focus leaving for another element (Tab, or a click on another control) commits and lets it
    // go there; only a blur to nowhere, or to the grid itself, hands focus back to the grid.
    const to = e.relatedTarget;
    const refocus = to === null || to === s.container;
    commitEdit(s, rank, row, c, (e.target as HTMLSelectElement).value, refocus);
  };
  const onEditorKeydown = (e: KeyboardEvent): void => {
    // The editor owns its keys; stop them reaching the grid (no roving/selection while editing).
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit(s);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      commitEdit(s, rank, row, c, (e.target as HTMLSelectElement).value);
    }
  };
  return html`<span
    role="gridcell"
    class="cell ${c.key} editing"
    ${styleProperties(style)}
    aria-readonly="false"
    aria-colindex=${colIndex + 1}
    ><select
      class="cell-editor"
      aria-label=${c.header ?? c.key}
      .value=${current}
      @blur=${onBlur}
      @keydown=${onEditorKeydown}
    >
      ${editor.options.map(
        (o) => html`<option value=${o.value} ?selected=${o.value === current}>${o.label}</option>`
      )}
    </select></span
  >`;
}

/**
 * Puts a DOM node a cell returned into that cell, also when the cell showed the same node before.
 * lit-html skips a value it has already committed, but rows are recycled: the row may have been shown
 * by another host in between, which took the node with it.
 */
class PlacedNodeDirective extends Directive {
  public render(node: Node): Node {
    return node;
  }

  public override update(part: ChildPart, [node]: [Node]): Node {
    if (node.parentNode !== part.parentNode) part.parentNode.insertBefore(node, part.endNode);
    return node;
  }
}
const placedNode = directive(PlacedNodeDirective);

/** What to render for a cell's value: anything lit-html takes, and a DOM node a row owns. */
function cellContent(value: unknown): unknown {
  return typeof value === 'object' && value !== null && 'nodeType' in value
    ? placedNode(value as Node)
    : value;
}

/** The cells of a row in `columns`, which are places in `VirtualListState.columns`. */
function rowTemplate<Row>(
  s: VirtualListState<Row>,
  row: Row,
  rank: number,
  editingKey: string | null,
  columns: readonly number[],
  styles: readonly StyleProperties[] | null
) {
  const cells = columns.map((colIndex) => {
    const c = s.columns[colIndex]!;
    const style = styles?.[colIndex] ?? CELL_STYLE;
    return processValue(
      editingKey === c.key && c.edit
        ? editorTemplate(s, c, row, rank, colIndex, style)
        : // Editable cells advertise `aria-readonly="false"`; read-only cells omit the attribute.
          html`<span
            role="gridcell"
            class="cell ${c.key}"
            ${styleProperties(style)}
            aria-readonly=${ifDefined(c.edit ? 'false' : undefined)}
            aria-colindex=${colIndex + 1}
            >${cellContent(c.cell(row))}</span
          >`,
      undefined
    );
  });
  // By column, so that a cell that stays while others come and go keeps its element and its focus.
  return html`${repeat(
    columns,
    (colIndex) => s.columns[colIndex]!.key,
    (_, i) => cells[i]
  )}`;
}

/**
 * Give the cell at `colIndex` the active cell's id and `data-active-cell`, and take both off every
 * other cell of `host` (all of them when `colIndex` is -1). The template binds neither attribute, so
 * writing them here never fights lit-html, and a hidden host sheds them as it sheds its row id.
 */
function markActiveCell<Row>(
  s: VirtualListState<Row>,
  host: HTMLElement,
  rank: number,
  colIndex: number
): void {
  for (const cell of host.children) {
    if (columnOf(cell) === colIndex) {
      cell.id = cellDomId(s, rank, colIndex);
      cell.toggleAttribute('data-active-cell', true);
    } else if (cell.hasAttribute('data-active-cell')) {
      cell.removeAttribute('id');
      cell.removeAttribute('data-active-cell');
    }
  }
}

/** Give `host` the height of row `rank`, or let it have that of its content. Outside the row effect: a host
 * needs either once. */
function sizeHost<Row>(s: VirtualListState<Row>, host: HTMLElement, rank: number): void {
  if (s.growth) s.growth.addHost(host);
  else host.style.height = `${s.layout.heightOf(rank)}px`;
}

/** The transform that puts a host at the place of row `rank`. */
const placeOf = <Row>(s: VirtualListState<Row>, rank: number): string =>
  `translateY(${s.layout.offsetOf(rank) - s.scroll.shift}px)`;

/** Give every host the size and place the present layout has for its row. A running slide would end at the
 * old place, so it ends now. */
export function placeHosts<Row>(s: VirtualListState<Row>): void {
  finishReorderAnimations(s);
  placeHeader(s);
  for (const { host, pos } of s.lifted ? [...s.pool, s.lifted] : s.pool) {
    const rank = pos.peek();
    if (!s.growth) sizeHost(s, host, Math.max(0, rank));
    if (rank >= 0) host.style.transform = placeOf(s, rank);
  }
}

export function makeEntry<Row>(s: VirtualListState<Row>): PoolEntry<Row> {
  const { options } = s;
  const host = document.createElement('div');
  host.setAttribute('role', 'row');
  host.className = PRESSABLE_CLASS;
  host.style.position = 'absolute';
  host.style.insetInlineStart = '0';
  host.style.width = '100%';
  sizeHost(s, host, 0);
  layoutGridRow(host, s.columns);
  s.layer.append(host);
  const entry: PoolEntry<Row> = { host, data: signal<Row | null>(null), pos: signal(-1) };
  // This row's views of the list-wide cursor, selection and editing state. The row effect
  // reads these rather than the list-wide signals, so a cursor move or a toggle re-renders only the
  // rows whose own answer changed: every computed re-evaluates (a comparison), but its `Object.is`
  // memoization stops the render effect of each row whose answer stayed the same.
  const isCursor = computed(() => entry.pos() === s.selected());
  // `aria-selected` tracks the explicit selection (by row id when `rowId` is set); with an empty
  // selection it falls back to the roving cursor so a single-select grid (no multi-select gesture)
  // still marks the focused row, unless a delta just emptied the explicit set.
  const isSelected = computed(() => {
    const sel = s.selection();
    if (isSelectionEmpty(sel)) return !s.keepsSelection && isCursor() && s.cursorSelects();
    const row = entry.data();
    if (row === null) return false;
    return selectionHas(sel, entry.pos(), s.options.rowId?.(row));
  });
  const editingKey = computed(() => {
    const edit = s.editing();
    return edit !== null && edit.rank === entry.pos() ? edit.columnKey : null;
  });
  // The column index of this row's active cell: -1 unless the row has the cursor and a cell of it
  // is active (see `VirtualListState.activeColumn`).
  const activeCell = computed(() => {
    if (!isCursor()) return -1;
    const key = s.activeColumn();
    return key === null ? -1 : s.columns.findIndex((c) => c.key === key);
  });
  s.disposers.push(isCursor.dispose, isSelected.dispose, editingKey.dispose, activeCell.dispose);
  // Keys this pooled host currently carries via rowAttrs, so they can be cleared when the host
  // is reused for a different row or hidden.
  let appliedRowAttrKeys: string[] = [];
  // One effect per row: reruns only when this row's data/pos or its own cursor/selection/editing
  // state changes.
  s.disposers.push(
    effect(() => {
      const row = entry.data();
      const pos = entry.pos();
      if (row === null || pos < 0) {
        host.style.display = 'none';
        delete host.dataset.testid;
        for (const key of appliedRowAttrKeys) host.removeAttribute(key);
        appliedRowAttrKeys = [];
        // A hidden pool host must shed the identity it carried while visible: its row `id` and
        // `data-rowindex`. Otherwise a window shrink that reuses low pool indices for the new
        // visible positions leaves high-index hosts hidden but still wearing their stale
        // id/rowindex, duplicating the visible host's. A duplicate id is invalid HTML
        // (axe-flagged) and `aria-activedescendant`/`getElementById`-based resolution can then
        // land on the stale hidden host instead of the visible one.
        host.removeAttribute('id');
        delete host.dataset.rowindex;
        markActiveCell(s, host, pos, -1);
        return;
      }
      host.style.display = 'grid'; // the layout `layoutGridRow` gave it
      host.style.transform = placeOf(s, pos);
      host.id = s.rowDomId(pos);
      // A name `nameRow` gave this host at another rank.
      const label = host.getAttribute('aria-labelledby');
      if (label !== null && label !== host.id && label.startsWith(s.rowIdPrefix)) {
        host.removeAttribute('aria-labelledby');
      }
      // Parallel test hook: the generated id stays the ARIA target (aria-activedescendant),
      // while `data-rowindex` gives tests a stable selector decoupled from the id scheme: assert
      // on `data-rowindex`, never on the id string.
      host.dataset.rowindex = String(pos);
      // 1-based, offset by 1 for the header row's own aria-rowindex="1".
      host.setAttribute('aria-rowindex', String(pos + 2));
      // Generic test seam: host gets data-testid when the caller provides rowTestId.
      if (options.rowTestId) {
        const tid = options.rowTestId(row);
        if (tid !== undefined) host.dataset.testid = tid;
        else delete host.dataset.testid;
      }
      // Generic test seam: host gets caller-derived attributes (e.g. data-task-id /
      // data-task-title) when rowAttrs is provided. Keys dropped since the last render of this
      // pooled host are removed first so attributes never leak across rows.
      if (options.rowAttrs) {
        const attrs = options.rowAttrs(row);
        for (const key of appliedRowAttrKeys) {
          if (attrs[key] === undefined) host.removeAttribute(key);
        }
        const nextKeys: string[] = [];
        for (const [key, value] of Object.entries(attrs)) {
          if (value === undefined) continue;
          setCheckedAttribute(host, key, value);
          nextKeys.push(key);
        }
        appliedRowAttrKeys = nextKeys;
      }
      const cursor = isCursor();
      const selected = isSelected();
      host.setAttribute('aria-selected', String(selected));
      host.classList.toggle('selected', selected);
      host.classList.toggle('cursor', cursor);
      // Headless state-exposure contract (ADR-0008): bare boolean presence attributes a consumer
      // styles via `[data-selected]` / `[data-cursor]`. Present when true, absent when false (no
      // data-selected="false"). Permanent API, emitted alongside the `selected`/`cursor` classes
      // above.
      host.toggleAttribute('data-selected', selected);
      host.toggleAttribute('data-cursor', cursor);
      const editing = editingKey();
      const active = activeCell();
      const view = s.columnView();
      const columns = rowColumns(
        view,
        active,
        editing === null ? -1 : s.columns.findIndex((c) => c.key === editing),
        s.entered?.parentElement === host ? columnOf(s.entered) : -1
      );
      render(rowTemplate(s, row, pos, editing, columns, view.styles), host);
      s.selectionColumn?.updateRow(host, row, pos, selected);
      s.reorder?.updateRow(host, row, pos);
      markActiveCell(s, host, pos, active);
      // When this row just entered edit mode, move focus to its <select> editor (keyboard
      // activation). Guarded so subsequent re-renders during an edit don't steal focus back.
      if (editing !== null) {
        const sel = host.querySelector<HTMLSelectElement>('select.cell-editor');
        if (sel && document.activeElement !== sel) {
          reserveEdge(s);
          sel.focus();
        }
      }
    })
  );
  return entry;
}

export function syncCount<Row>(s: VirtualListState<Row>): void {
  s.scroll.resize(s.layout.offsetOf(s.count));
  s.container.setAttribute('aria-rowcount', String(s.count + 1));
}

/** Re-render the window after a delta: the row count, then the rows (see {@link renderRows}). */
export function renderWindow<Row>(s: VirtualListState<Row>): void {
  syncCount(s);
  const place = s.restoresScroll;
  if (place !== null && s.count > 0) {
    s.restoresScroll = null;
    stickHeader(s); // the rows can have given the grid its height
    s.scroll.to(offsetAt(s.layout, place));
  }
  renderRows(s);
}

/**
 * The viewport moved (a scroll, or a cursor move that scrolled): re-slice the rendered rows from
 * the data the list already holds, then tell the host the window it now needs.
 */
export function followViewport<Row>(s: VirtualListState<Row>): void {
  const view = readViewport(s);
  renderRows(s, view);
  // Rows measured while they rendered can have moved the position, which the list then knows itself.
  emitWindow(s, { height: view.height, offset: s.scroll.offset });
}

/** Scroll to the position `offset`, and render the rows there without waiting for the event. */
export function scrollTo<Row>(s: VirtualListState<Row>, offset: number): void {
  s.scroll.to(offset);
  followViewport(s);
}

/** The ranks to render now: the part of the data window the viewport shows, plus overscan. */
function renderRange<Row>(
  s: VirtualListState<Row>,
  view: Viewport = readViewport(s)
): VisibleRange {
  return computeRenderRange(
    { start: s.windowStart, end: s.windowStart + s.rows.length },
    view.offset,
    view.height,
    coveredHeight(s),
    s.layout,
    s.overscan,
    s.keptRows
  );
}

/**
 * Whether the row whose cell has focus is about to leave its host: its rank is no longer rendered,
 * or another row takes the rank. Rows are compared by `rowId`. Without one, a new object at the same
 * rank is taken for an edit of the same row, unless either object shows that the rows shifted.
 */
function enteredRowLeaves<Row>(s: VirtualListState<Row>, { start, end }: VisibleRange): boolean {
  const host = s.entered?.parentElement;
  const entry = host && s.pool.find((e) => e.host === host);
  if (!entry) return false;
  const rank = entry.pos.peek();
  if (rank < start || rank >= end) return true;
  const before = entry.data.peek();
  const after = rowAt(s, rank);
  if (before === after) return false;
  if (before === null || after === null) return true;
  const { rowId } = s.options;
  if (rowId) return rowId(before) !== rowId(after);
  return s.rows.includes(before) || s.pool.some((e) => e.data.peek() === after);
}

/** A grid with more cells than this rendered is reported in development. */
const CELL_LIMIT = 4000;

// By container, which `sb-table` and `sb-virtual-list` keep when they create their list again.
const reportedCells = new WeakSet<HTMLElement>();

function reportCellCount<Row>(s: VirtualListState<Row>): void {
  // Without a width, as in a hidden grid, it is not known which columns are in view.
  if (s.container.clientWidth === 0) return;
  const rows = s.pool.filter((entry) => entry.pos.peek() >= 0).length;
  const columns = s.columnView.peek().indexes.length;
  const cells = rows * columns;
  if (cells <= CELL_LIMIT || reportedCells.has(s.container)) return;
  reportedCells.add(s.container);
  const tag = gridTag(s.container);
  emitDiagnostic({
    code: TOO_MANY_CELLS.code,
    message:
      `${tag.includes('-') ? 'The grid of ' : ''}<${tag}> renders ${cells} cells (${rows} rows of ` +
      `${columns} columns), more than ${CELL_LIMIT}, which makes it slow. Fix: give the grid a ` +
      'height, or every row is in view and renders. If it has one, give the columns a width and the ' +
      'grid a width of its own, or every column is in view and renders; rows that grow render every ' +
      `column, so show fewer. See: ${TOO_MANY_CELLS.url}.`,
    nodeName: tag,
    severity: 'warn',
  });
}

// As in virtual-list-input.ts: only the bare `process.env.NODE_ENV` read folds in a production bundle, and
// with no `process` at all the page takes the development posture.
export let cellCountReport: typeof reportCellCount | undefined;
try {
  if (process.env.NODE_ENV !== 'production') cellCountReport = reportCellCount;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  cellCountReport = reportCellCount;
}

/**
 * Grow the pool to `size` hosts. A host is bound to a rank modulo the pool's size, so each rendered
 * row's host moves to its rank's new slot: the row stays in the element it is in, with its focus.
 */
function growPool<Row>(s: VirtualListState<Row>, size: number, { start, end }: VisibleRange): void {
  const kept = new Map<number, PoolEntry<Row>>();
  const spare: PoolEntry<Row>[] = [];
  for (const entry of s.pool) {
    const rank = entry.pos.peek();
    if (rank >= start && rank < end) kept.set(rank % size, entry);
    else spare.push(entry);
  }
  for (let slot = 0; slot < size; slot++) {
    // A pooled row's effect lives until `dispose()` (via `s.disposers`), not until whatever
    // effect called `apply()` re-runs.
    s.pool[slot] = kept.get(slot) ?? spare.pop() ?? unowned(() => makeEntry(s));
  }
}

/**
 * Show the rows {@link renderRange} picks from the data window. Most scrolls bring none into view, and then
 * the hosts stay as they are: only the columns can be others. What else changes under the same rows (the
 * cursor, the selection, an editor, a measured height) reaches the hosts without this function, and other
 * data is another `rows` array.
 */
export function renderRows<Row>(s: VirtualListState<Row>, view?: Viewport): void {
  const range = renderRange(s, view);
  const { bound } = s;
  if (bound?.rows === s.rows && bound.start === range.start && bound.end === range.end) {
    followColumns(s);
  } else bindRows(s, range);
  syncCursorReference(s);
  s.growth?.rendered();
  s.reorder?.rendered();
}

/**
 * Assign the rows of `range` to pooled hosts
 * (growing the pool as needed), hide the rest, and keep the shown hosts in rank order in the DOM.
 *
 * A host is bound to a rank (`rank % pool.length`) and never to an offset in the window. A window that
 * shifts by one row therefore moves one host to the rank that entered; every other host
 * keeps its rank and, when the source re-sends the same row object, its data, so its render effect
 * does not run. A range never holds more contiguous ranks than the pool has hosts, so no two of
 * them share one.
 */
function bindRows<Row>(s: VirtualListState<Row>, range: VisibleRange): void {
  // A cell in use is left before any host changes, so that the control's own blur and change handlers
  // still see its row, and so that every browser commits an edit once. The handlers may apply a delta, so
  // the range is read again.
  if (enteredRowLeaves(s, range)) {
    releaseCell(s);
    range = renderRange(s);
  }
  const edit = s.editing.peek();
  if (
    edit !== null &&
    (edit.rank < range.start || edit.rank >= range.end || rowAt(s, edit.rank) === null)
  ) {
    // An edit whose row a delta took out of view closes; the user did not leave it.
    if (isRendered(s, edit.rank)) leaveEditor(s);
    else endEdit(s);
    range = renderRange(s);
  }
  const { start, end } = range;
  // A host takes another rank, where a running slide would not let it be drawn.
  if (s.bound?.start !== start || s.bound.end !== end) finishReorderAnimations(s);
  s.bound = { end, rows: s.rows, start };
  const grows = s.pool.length < end - start;
  if (grows) growPool(s, end - start, range);
  const size = s.pool.length;
  const bound = new Array<boolean>(size).fill(false);
  const moved = new Array<boolean>(size).fill(false);
  // `pos` and `data` are two separate signal writes per entry; un-batched, a moved row's effect
  // would flush twice, once with its new position and stale data and again with the new data, a
  // torn intermediate render. batch() coalesces every entry's writes below into a single flush, so
  // each row renders once, already at its new position with its new data and columns.
  const lifted = s.lifted?.pos.peek();
  batch(() => {
    followColumns(s);
    for (let rank = start; rank < end; rank++) {
      const slot = rank % size;
      const entry = s.pool[slot];
      if (!entry || rank === lifted) continue;
      bound[slot] = true;
      moved[slot] = entry.pos.peek() !== rank;
      entry.pos.set(rank);
      entry.data.set(rowAt(s, rank));
    }
    s.pool.forEach((entry, slot) => {
      if (bound[slot]) return;
      entry.pos.set(-1);
      entry.data.set(null);
    });
  });
  if (grows) cellCountReport?.(s);
  // Reading order follows rank (a screen reader's browse mode walks the DOM, not the transforms).
  // Hosts that kept their rank are already in order relative to each other, so only a host that
  // changed rank is moved: right after the host of the rank before it.
  let previous: HTMLElement | null = null;
  for (let rank = start; rank < end; rank++) {
    const slot = rank % size;
    const host = s.pool[slot]?.host;
    if (!host || rank === lifted) continue;
    if (moved[slot]) {
      if (previous === null) {
        if (s.layer.firstElementChild !== host) s.layer.prepend(host);
      } else if (host.previousElementSibling !== previous) {
        previous.after(host);
      }
    }
    previous = host;
  }
}

/**
 * Jump the slides the last re-rank started to their end (see {@link slideReorderedRows}). With no
 * fill, an ended slide leaves its host at its committed slot; `finish()` rather than `cancel()`
 * because a cancel rejects the animation's `finished` promise.
 */
export function finishReorderAnimations<Row>(s: VirtualListState<Row>): void {
  for (const animation of s.reorderAnimations) animation.finish();
  s.reorderAnimations = [];
}

/**
 * The grids whose `sort` changed and whose rows have not come since. The next ones answer the sort and jump
 * to their places. By container, since `GridView` can create the table again before they come.
 */
export const awaitsSortedRows = new WeakSet<HTMLElement>();

/** What a list shows and where it draws it, as it was before a delta. */
export type Shown<Row> = Pick<
  VirtualListState<Row>,
  'bound' | 'count' | 'layout' | 'windowStart'
> & {
  readonly shift: number;
};

/** The ids of the rows that `shown` has hosts for. */
function shownIdentity<Row>(
  { bound, count, windowStart }: Pick<Shown<Row>, 'bound' | 'count' | 'windowStart'>,
  rowId: (row: Row) => string
): WindowIdentity {
  const { end, rows, start } = bound ?? { end: windowStart, rows: [], start: windowStart };
  return windowIdentity(rows.slice(start - windowStart, end - windowStart), start, count, rowId);
}

/**
 * After `renderWindow` committed a delta that is a re-rank of the rows on the screen (see
 * {@link shownStep}), slide each moved row's host from where its row was drawn in `before` to its place
 * now: a FLIP on the live hosts with the Web Animations API. A row that was not shown before has no place to
 * come from and is there at once. Slides that still run end when their hosts show other rows.
 *
 * Not `document.startViewTransition`: while a view transition runs, its `::view-transition`
 * overlay takes every click on the page, and named rows are not hit-testable while they take part
 * in one, so a click on the list during the re-rank would be lost. A transform animation leaves the
 * hosts live: the browser hit-tests each at the place it is drawn, and `handlePointerDown` takes the
 * rank from the hit host.
 */
export function slideReorderedRows<Row>(
  s: VirtualListState<Row>,
  before: Shown<Row>,
  rowId: (row: Row) => string
): void {
  const step = shownStep(shownIdentity(before, rowId), shownIdentity(s, rowId));
  if (step.kind === 'kept') return;
  finishReorderAnimations(s);
  if (step.kind === 'replaced' || prefersReducedMotion()) return;
  if (typeof s.layer.animate !== 'function') return;
  for (const { host, pos } of s.pool) {
    const to = pos.peek();
    const from = step.from.get(to);
    if (from === undefined) continue;
    // By place and not by rank: rows that grow also move a row that kept its rank.
    const top = before.layout.offsetOf(from);
    if (top === s.layout.offsetOf(to)) continue;
    s.reorderAnimations.push(
      host.animate(
        [{ transform: `translateY(${top - before.shift}px)` }, { transform: placeOf(s, to) }],
        SLIDE_TIMING
      )
    );
  }
}
