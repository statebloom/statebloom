// Which columns the rows of `createVirtualList` render: those in view when the columns together are wider
// than the grid, else all of them.
//
// The header always has every cell, so its cells say where each column is, how wide it is and whether CSS
// hides it, in both text directions. A body cell is placed in the track its column has in the header.
//
// Rows that grow render every column: the height of a row would otherwise change with a scroll sideways.
//
// The pinned columns (`VirtualListColumn.pinned`) are the first ones, and stick to the start edge in the header and in the
// rows. They stick side by side whatever gap or padding the rows have, so nothing shows between them, and the
// scroll padding of the grid is the room they cover: what scrolls a cell or a control into view, here or in the
// browser, keeps it clear of them.
import { PINNED_COLUMN_ORDER } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import type { StyleProperties } from './style-properties.js';
import { resolveTextDirection } from './text-direction.js';
import { reserveEdge, scrollActiveCellIntoView } from './virtual-list-cells.js';
import { CELL_STYLE, SELECTION_COLUMN_KEY } from './virtual-list-scaffold.js';
import { gridTag, type VirtualListState } from './virtual-list-state.js';
import type { VirtualListColumn } from './virtual-list-types.js';

/** How many columns are rendered beyond each edge of the part in view. */
const MORE_COLUMNS = 2;

/** Where the columns are, in a grid that they are wider than. */
export interface ColumnEdges {
  /** The width that the pinned columns cover at the start edge. */
  readonly covered: number;
  /** The pinned columns that have a track, by their place in `VirtualListState.columns`. */
  readonly pinned: readonly number[];
  /** The other columns that have a track, with the distance of both edges from the start of the row. */
  readonly shown: ReadonlyArray<{
    readonly end: number;
    readonly index: number;
    readonly start: number;
  }>;
  /** The style of a body cell in each column. */
  readonly styles: readonly StyleProperties[];
}

/** The columns that every row renders. */
export interface ColumnView {
  /** Their range in `ColumnEdges.shown`. */
  readonly from: number;
  /** Their places in `VirtualListState.columns`, ascending. */
  readonly indexes: readonly number[];
  /** `ColumnEdges.styles`, or null while every column is rendered and none sticks. */
  readonly styles: readonly StyleProperties[] | null;
  readonly to: number;
}

/** The view of all `count` columns. */
export const everyColumn = (count: number): ColumnView => ({
  from: 0,
  indexes: Array.from({ length: count }, (_, index) => index),
  styles: null,
  to: count,
});

/** How many of `columns` stick to the start edge when there is room: the pinned ones that come first, and the
 * checkboxes before them. */
export function countPinnable(
  columns: ReadonlyArray<Pick<VirtualListColumn<never>, 'key' | 'pinned'>>
): number {
  const first = columns[0]?.key === SELECTION_COLUMN_KEY ? 1 : 0;
  const end = columns.findIndex(({ pinned }, index) => index >= first && !pinned);
  const count = end < 0 ? columns.length : end;
  return count === first ? 0 : count;
}

/** A pinned cell is as high as its row, so that no part of a cell under it shows. */
const FULL_HEIGHT = { 'align-content': 'center', 'align-self': 'stretch' };

/** The style of a cell that sticks at `inset`, beside {@link CELL_STYLE}. */
const pinnedAt = (inset: number) => ({
  ...FULL_HEIGHT,
  // not-ui-text: a color
  'background-color': 'var(--sb-surface, Canvas)',
  'inset-inline-start': `${inset}px`,
  position: 'sticky',
  'z-index': '1',
});

/** Give the header cells that can stick the height they need for it. Once, since a cell that changes its
 * height while the resize observer reports is reported as an error. */
export function mountPinnedHeaders<Row>({ header, pinnable }: VirtualListState<Row>): void {
  for (const cell of [...header.children].slice(0, pinnable) as HTMLElement[]) {
    for (const [name, value] of Object.entries(FULL_HEIGHT)) cell.style.setProperty(name, value);
  }
}

/**
 * Let the headers of the pinned columns stick, when the columns are wider than the grid (`overflows`) and
 * these take no more than half of it. Returns the width they cover, and the style of each.
 */
function pinHeaders<Row>(
  s: VirtualListState<Row>,
  overflows: boolean
): { readonly covered: number; readonly styles: ReadonlyArray<ReturnType<typeof pinnedAt>> } {
  const { container, header, pinnable } = s;
  if (pinnable === 0) return { covered: 0, styles: [] };
  const cells = [...header.children].slice(0, pinnable) as HTMLElement[];
  let covered = 0;
  const styles = cells.map(({ offsetWidth }, index) => {
    // A width is rounded, so each lies a pixel over the one before.
    const style = pinnedAt(Math.max(0, covered - index));
    covered += offsetWidth; // 0 for one that CSS hides
    return style;
  });
  const sticks = overflows && covered > 0 && covered <= container.clientWidth / 2;
  for (const [index, { style }] of cells.entries()) {
    for (const [name, value] of Object.entries(styles[index]!)) {
      if (name in FULL_HEIGHT) continue;
      if (sticks) style.setProperty(name, value);
      else style.removeProperty(name);
    }
  }
  reserveEdge(s, sticks ? covered : 0);
  return sticks ? { covered, styles } : { covered: 0, styles: [] };
}

/** Read from the header where the columns are, after the browser laid them out again. */
export function measureColumns<Row>(s: VirtualListState<Row>): void {
  const { container, header } = s;
  const before = s.columnEdges;
  if (before && container.clientWidth === 0) return; // hidden: it comes back as it was
  s.columnEdges = null;
  const overflows = container.scrollWidth > container.clientWidth;
  // Before the others are read: a header that no longer sticks is back at its own place.
  const pins = pinHeaders(s, overflows);
  if (!overflows) return;
  const rtl = resolveTextDirection(container) === 'rtl';
  const pinned: number[] = [];
  const shown: Array<ColumnEdges['shown'][number]> = [];
  const styles = Array.from(header.children, (cell, index): StyleProperties => {
    const { offsetLeft, offsetParent, offsetWidth } = cell as HTMLElement;
    const pin = pins.styles[index];
    // Without an offset parent it has `display: none`, and the cells after it move up a track.
    if (offsetParent !== null) {
      const start = rtl ? header.offsetWidth - offsetLeft - offsetWidth : offsetLeft;
      if (pin) pinned.push(index);
      else shown.push({ end: start + offsetWidth, index, start });
    }
    return { ...CELL_STYLE, 'grid-column': String(pinned.length + shown.length), ...pin };
  });
  // The same array again while no cell changed its place, so that no row renders for a new width alone.
  const same = before?.styles.every(
    (style, i) =>
      style['grid-column'] === styles[i]!['grid-column'] &&
      style['inset-inline-start'] === styles[i]!['inset-inline-start']
  );
  const { covered } = pins;
  s.columnEdges = { covered, pinned, shown, styles: same ? before!.styles : styles };
  // Columns that stick now may lie over the cell the user is on.
  if (covered > (before?.covered ?? 0) && container.matches(':focus-within')) {
    scrollActiveCellIntoView(s);
  }
}

/** Choose the columns for how far the grid is scrolled sideways. Rows that show a row render again when
 * they are others. */
export function followColumns<Row>(s: VirtualListState<Row>): void {
  if (s.columnEdges === undefined) measureColumns(s);
  const before = s.columnView.peek();
  const count = s.columns.length;
  if (!s.columnEdges || s.growth) {
    const styles = s.columnEdges?.covered ? s.columnEdges.styles : null;
    if (before.styles !== styles || before.indexes.length !== count) {
      s.columnView.set({ ...everyColumn(count), styles });
    }
    return;
  }
  const { covered, pinned, shown, styles } = s.columnEdges;
  // From the start of the row in both directions: right to left, the position is negative.
  const start = Math.abs(s.container.scrollLeft);
  const left = start + covered;
  const right = start + s.container.clientWidth;
  const first = shown.findIndex(({ end }) => end > left);
  const after = shown.findIndex(({ start }) => start >= right);
  const from = Math.max(0, (first < 0 ? shown.length : first) - MORE_COLUMNS);
  const to = after < 0 ? shown.length : Math.min(shown.length, after + MORE_COLUMNS);
  if (before.styles === styles && before.from === from && before.to === to) return;
  const indexes = [...pinned, ...shown.slice(from, to).map(({ index }) => index)];
  if (s.selectionColumn && indexes[0] !== 0) indexes.unshift(0);
  s.columnView.set({ from, indexes, styles, to });
}

/** The columns one row renders: those of `view`, and the `kept` ones (-1 for none) wherever they are. */
export function rowColumns(view: ColumnView, ...kept: number[]): readonly number[] {
  const more = kept.filter((index) => index >= 0 && !view.indexes.includes(index));
  if (more.length === 0) return view.indexes;
  return [...new Set([...view.indexes, ...more])].sort((a, b) => a - b);
}

// By container, which `sb-table` and `sb-virtual-list` keep when they create their list again.
const reported = new WeakSet<HTMLElement>();

function reportOrder<Row>({ columns, container, pinnable }: VirtualListState<Row>): void {
  const late = columns.slice(pinnable).filter(({ pinned }) => pinned);
  if (late.length === 0 || reported.has(container)) return;
  reported.add(container);
  const tag = gridTag(container);
  const keys = late.map(({ key }) => `"${key}"`).join(', ');
  emitDiagnostic({
    code: PINNED_COLUMN_ORDER.code,
    message:
      `<${tag}> has a pinned column after one that is not pinned (${keys}), so it scrolls away with the ` +
      'others. The grid does not move columns: their order is the one the keyboard and a screen reader ' +
      `follow. Fix: declare the pinned columns first in columns. See: ${PINNED_COLUMN_ORDER.url}.`,
    nodeName: tag,
    severity: 'warn',
  });
}

// As in virtual-list-input.ts: only the bare `process.env.NODE_ENV` read folds in a production bundle, and
// with no `process` at all the page takes the development posture.
/** {@link reportOrder} where development checks run. */
export let pinnedOrderReport: typeof reportOrder | undefined;
try {
  if (process.env.NODE_ENV !== 'production') pinnedOrderReport = reportOrder;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  pinnedOrderReport = reportOrder;
}
