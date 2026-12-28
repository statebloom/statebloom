// Which columns the rows of `createVirtualList` render: those in view when the columns together are wider
// than the grid, else all of them.
//
// The header always has every cell, so its cells say where each column is, how wide it is and whether CSS
// hides it, in both text directions. A body cell is placed in the track its column has in the header.
//
// Rows that grow render every column: the height of a row would otherwise change with a scroll sideways.
import type { StyleProperties } from './style-properties.js';
import { resolveTextDirection } from './text-direction.js';
import { CELL_STYLE } from './vlist-scaffold.js';
import type { VListState } from './vlist-state.js';

/** How many columns are rendered beyond each edge of the part in view. */
const MORE_COLUMNS = 2;

/** Where the columns are, in a grid that they are wider than. */
export interface ColumnEdges {
  /** The columns that have a track, with the distance of both edges from the start of the row. */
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
  /** Their places in `VListState.columns`, ascending. */
  readonly indexes: readonly number[];
  /** `ColumnEdges.styles`, or null while every column is rendered. */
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

/** Read from the header where the columns are, after the browser laid them out again. */
export function measureColumns<Row>(s: VListState<Row>): void {
  const { container, header } = s;
  const before = s.columnEdges;
  if (before && container.clientWidth === 0) return; // hidden: it comes back as it was
  s.columnEdges = null;
  if (container.scrollWidth <= container.clientWidth) return;
  const rtl = resolveTextDirection(container) === 'rtl';
  const shown: Array<ColumnEdges['shown'][number]> = [];
  const styles = Array.from(header.children, (cell, index) => {
    const { offsetLeft, offsetParent, offsetWidth } = cell as HTMLElement;
    // Without an offset parent it has `display: none`, and the cells after it move up a track.
    if (offsetParent !== null) {
      const start = rtl ? header.offsetWidth - offsetLeft - offsetWidth : offsetLeft;
      shown.push({ end: start + offsetWidth, index, start });
    }
    return { ...CELL_STYLE, 'grid-column': String(shown.length) };
  });
  // The same array again while no column changed its track, so that no row renders for a new width alone.
  const same = before?.styles.every(
    (style, i) => style['grid-column'] === styles[i]!['grid-column']
  );
  s.columnEdges = { shown, styles: same ? before!.styles : styles };
}

/** Choose the columns for how far the grid is scrolled sideways. Rows that show a row render again when
 * they are others. */
export function followColumns<Row>(s: VListState<Row>): void {
  if (s.columnEdges === undefined) measureColumns(s);
  const before = s.columnView.peek();
  if (!s.columnEdges || s.growth) {
    if (before.styles) s.columnView.set(everyColumn(s.columns.length));
    return;
  }
  const { shown, styles } = s.columnEdges;
  // From the start of the row in both directions: right to left, the position is negative.
  const left = Math.abs(s.container.scrollLeft);
  const right = left + s.container.clientWidth;
  const first = shown.findIndex(({ end }) => end > left);
  const after = shown.findIndex(({ start }) => start >= right);
  const from = Math.max(0, (first < 0 ? shown.length : first) - MORE_COLUMNS);
  const to = after < 0 ? shown.length : Math.min(shown.length, after + MORE_COLUMNS);
  if (before.styles === styles && before.from === from && before.to === to) return;
  const indexes = shown.slice(from, to).map(({ index }) => index);
  if (s.selectionColumn && indexes[0] !== 0) indexes.unshift(0);
  s.columnView.set({ from, indexes, styles, to });
}

/** The columns one row renders: those of `view`, and the `kept` ones (-1 for none) wherever they are. */
export function rowColumns(view: ColumnView, ...kept: number[]): readonly number[] {
  const more = kept.filter((index) => index >= 0 && !view.indexes.includes(index));
  if (more.length === 0) return view.indexes;
  return [...new Set([...view.indexes, ...more])].sort((a, b) => a - b);
}
