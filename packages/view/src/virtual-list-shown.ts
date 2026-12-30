// Which column a cell of a grid row belongs to, and which cells the page shows. A row may render only some
// of its cells (virtual-list-columns.ts), so a cell's place in the row does not tell its column. A consumer may
// hide a column with CSS (`display: none` below a breakpoint, say); its cells stay in the DOM, and the
// keyboard must pass over them.

/** The place of the column of `cell`, a header or body cell, in `VirtualListState.columns`. */
export const columnOf = (cell: Element): number => Number(cell.getAttribute('aria-colindex')) - 1;

/**
 * Whether `cell` is not itself hidden with `display: none` or `visibility`. Only the cell counts: in
 * a grid that is hidden as a whole, or detached, no column is.
 */
export function isShown(cell: Element): boolean {
  const { display, visibility } = getComputedStyle(cell);
  return display !== 'none' && visibility !== 'hidden' && visibility !== 'collapse';
}

/** The index of the first shown cell from `from` on, in the direction of `step`; -1 when none is. */
export function shownIndex(cells: ArrayLike<Element>, from: number, step: -1 | 1): number {
  for (let i = from; ; i += step) {
    const cell = cells[i];
    if (!cell) return -1;
    if (isShown(cell)) return i;
  }
}

/** `at` when its cell is shown, else the nearest shown one before it, else after it, else -1. */
export function nearestShown(cells: ArrayLike<Element>, at: number): number {
  const before = shownIndex(cells, at, -1);
  return before >= 0 ? before : shownIndex(cells, at, 1);
}
