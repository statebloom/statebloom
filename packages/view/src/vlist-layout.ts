// Pure layout arithmetic for the virtual list: where each row is (the row model) and what the
// viewport shows of them. Every reader of a row's height goes through the row model. The sticky header permanently covers
// `headerHeight` of the viewport, so scroll-position-to-rank conversions and hit-testing all need to
// account for it, but the offset is applied asymmetrically at each site (see the per-function
// comments below), which makes the arithmetic easy to get subtly wrong when duplicated inline. This
// module is the single place it lives; the virtual-list call sites only wire scroll/DOM state into
// these functions.

/** Clamp `n` into `[lo, hi]`. The one copy the virtual-list modules share. */
export const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

/**
 * Where the rows are, in pixels from the top of the first one. The heights are fixed for the life of a
 * model; other heights are another model. Reading one is a multiplication or a division, so the list
 * keeps no height or offset of its own.
 */
export interface RowModel {
  heightOf(rank: number): number;
  /** The top of row `rank`. The offset of the row count is the height of all rows together. */
  offsetOf(rank: number): number;
  /** The row that `offset` falls in. */
  rankAt(offset: number): number;
  /** How many rows, from the top of row `from` on, it takes to fill `height`. */
  rowsIn(height: number, from: number): number;
}

/** The model of rows that all have one height. */
export const constantRows = (rowHeight: number): RowModel => ({
  heightOf: () => rowHeight,
  offsetOf: (rank) => rank * rowHeight,
  rankAt: (offset) => Math.floor(offset / rowHeight),
  rowsIn: (height) => Math.ceil(height / rowHeight),
});

/**
 * The offset in `after` that shows what `offset` shows in `before`: the same row first, scrolled by the
 * same share of its height.
 */
export function carryOffset(before: RowModel, after: RowModel, offset: number): number {
  const rank = before.rankAt(offset);
  const top = before.offsetOf(rank);
  const height = before.heightOf(rank);
  // Also keeps a position that needs no change free of rounding.
  if (after.offsetOf(rank) === top && after.heightOf(rank) === height) return offset;
  return after.offsetOf(rank) + ((offset - top) / height) * after.heightOf(rank);
}

/** The `[start, end)` row-index range the current scroll position shows, overscan included, which
 * the list reports as its window. */
export interface VisibleRange {
  readonly end: number;
  readonly start: number;
}

// The sticky header permanently covers `headerHeight` of the viewport, so both the
// scrollTop-to-rank conversion and the visible-row estimate subtract it.
//
// The range is the viewport's, never clamped to the result count. The window is a standing request:
// the host keeps answering it until the list asks again, and the list asks again only on a scroll
// or a cursor move. A request clamped to the count it was made at (`[0, 1)` while the result held
// one row) would keep the host answering `[0, 1)` after the result grew, so the new ranks would
// never be loaded or rendered. A host answers a range past the end with the rows that exist.
//
// `kept` is the least number of rows below the header to count on; see `VListState.keptRows`.
export function computeVisibleRange(
  scrollTop: number,
  viewportHeight: number,
  headerHeight: number,
  rows: RowModel,
  overscan: number,
  kept = -Infinity
): VisibleRange {
  const first = rows.rankAt(scrollTop);
  // `+ 1`: with scrollTop part-way through row `first`, one more row intersects the viewport than
  // `visible` counts. Derived from `first`, not the raw scrollTop, so the range (and so the host
  // request) only changes when the scroll crosses a row boundary.
  const visible = Math.max(rows.rowsIn(viewportHeight - headerHeight, first), kept) + 1;
  return { start: Math.max(0, first - overscan), end: first + visible + overscan };
}

/**
 * The row count an unmeasured viewport (`viewportHeight <= 0`: a hidden or not yet laid-out
 * container) is sized as below the header. Bounds the render of a list mounted while hidden, so an
 * in-memory result of any size builds at most this many rows plus overscan until the container
 * gains a height.
 */
export const UNMEASURED_VIEWPORT_ROWS = 20;

/**
 * The ranks the list renders out of the data window it holds, `data`. Every row any part of
 * which shows below the sticky header, plus `overscan` rows each side, fits in `capacity` rows
 * whatever the scroll position. A data window no larger than that is rendered whole (a host that
 * answers `onWindowChange` delivers about that much); a larger one (an in-memory host handing over
 * its whole result) is cut to the `capacity` rows around the viewport.
 *
 * Row `r` starts at `headerHeight + rows.offsetOf(r)` in scroll content and the header covers
 * `[scrollTop, scrollTop + headerHeight)`, so the first row on screen is `rows.rankAt(scrollTop)`.
 * Same first row, and same `kept`, as in `computeVisibleRange`.
 * Non-positive `viewportHeight` (no layout yet): sized as {@link UNMEASURED_VIEWPORT_ROWS} rows.
 */
export function computeRenderRange(
  data: VisibleRange,
  scrollTop: number,
  viewportHeight: number,
  headerHeight: number,
  rows: RowModel,
  overscan: number,
  kept = -Infinity
): VisibleRange {
  const first = rows.rankAt(scrollTop);
  const visibleRows =
    viewportHeight > 0
      ? Math.max(0, kept, rows.rowsIn(viewportHeight - headerHeight, first))
      : UNMEASURED_VIEWPORT_ROWS;
  const capacity = visibleRows + 1 + overscan * 2;
  if (data.end - data.start <= capacity) return data;
  const start = clamp(first - overscan, data.start, data.end - capacity);
  return { start, end: start + capacity };
}

// Returns the `scrollTop` value to scroll to in order to bring `rank` into view, or `null` if it is
// already fully visible. The two cases are mutually exclusive: "scroll up to reveal the top" is
// checked first, and "scroll down to reveal the bottom" only applies when the top is already in
// view.
export function computeScrollAdjustment(
  rank: number,
  scrollTop: number,
  viewportHeight: number,
  headerHeight: number,
  rows: RowModel
): number | null {
  const top = rows.offsetOf(rank);
  // `+ headerHeight`: the row's true bottom edge in scroll-content coordinates sits one
  // header's-worth further down than `top + height` alone (layer is offset by headerHeight).
  const bottom = top + rows.heightOf(rank) + headerHeight;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportHeight) return bottom - viewportHeight;
  return null; // already visible, no scroll needed
}
