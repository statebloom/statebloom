// The row height of a virtual list: a number of pixels, or a CSS length that follows the font.
//
// A length is written on the header row, and the height the browser gives it, rounded up to a whole
// pixel, is the height of every row. So there is no element for measuring, and the arithmetic of the row
// model stays exact. The list's `ResizeObserver` watches the header row then, which reports a change of
// the root font size, of the grid's own font or line height, and of a web font that loads. With a number
// nothing is measured, observed or listened to.
//
// A change of height keeps the rows, their cells and what has focus in them. The row at the top stays
// there, scrolled by the same share of its height, unless the end of the list no longer reaches that far.
import { ROW_HEIGHT_LENGTH } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { carryOffset, constantRows } from './vlist-layout.js';
import { finishReorderAnimations, followViewport, placeHosts, syncCount } from './vlist-rows.js';
import { SELECTION_COLUMN_KEY } from './vlist-scaffold.js';
import { gridTag, type VListState } from './vlist-state.js';

/** The height rows have until the header row has a box to measure: in a hidden grid, or without layout. */
export const UNMEASURED_ROW_HEIGHT = 36;

/** The height used in place of a length that cannot be measured: one line and room around it. */
const FALLBACK_LENGTH = 'calc(1lh + 0.75rem)';

// By container, which `sb-table` and `sb-virtual-list` keep when they create their list again.
const reportedLengths = new WeakSet<HTMLElement>();

function reportLength(container: HTMLElement, length: string): void {
  if (reportedLengths.has(container)) return;
  reportedLengths.add(container);
  const tag = gridTag(container);
  emitDiagnostic({
    code: ROW_HEIGHT_LENGTH.code,
    message:
      `<${tag}> has the row height ${JSON.stringify(length)}, which is no CSS length above zero, so ` +
      `its rows are ${FALLBACK_LENGTH} high. Fix: write a number of pixels, or a length with a unit ` +
      `and no percentage, such as '2.25rem' or '${FALLBACK_LENGTH}'. See: ${ROW_HEIGHT_LENGTH.url}.`,
    nodeName: tag,
    severity: 'warn',
  });
}

// As in vlist-input.ts: only the bare `process.env.NODE_ENV` read folds in a production bundle, and
// with no `process` at all the page takes the development posture.
let lengthReport: typeof reportLength | undefined;
try {
  if (process.env.NODE_ENV !== 'production') lengthReport = reportLength;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  lengthReport = reportLength;
}

/** The height of the header row, rounded up to a whole pixel, or null while it has no box. */
function measureHeader<Row>({ container, header }: VListState<Row>): number | null {
  if (header.getClientRects().length === 0) return null;
  // The used value of `height`, without the border a theme may add and whatever transform is running.
  const height = (): number => Math.ceil(Number.parseFloat(getComputedStyle(header).height));
  if (!(height() > 0)) {
    lengthReport?.(container, header.style.height);
    header.style.height = FALLBACK_LENGTH;
  }
  return height() || null;
}

/** Write `rowHeight` on the header row. Returns the height of the rows, or null while it is unknown. */
function sizeHeader<Row>(s: VListState<Row>, rowHeight: number | string): number | null {
  const { container, header } = s;
  s.rowsMeasured = typeof rowHeight === 'string';
  if (typeof rowHeight === 'number') {
    header.style.height = `${rowHeight}px`;
    return rowHeight;
  }
  // `outline-offset` takes a length and nothing else: no percentage and no keyword such as `auto`.
  const valid = typeof CSS === 'undefined' || CSS.supports('outline-offset', rowHeight);
  if (!valid) lengthReport?.(container, rowHeight);
  header.style.height = valid ? rowHeight : FALLBACK_LENGTH;
  // A checkbox fills its cell, and stays a target of 24 by 24 px (WCAG 2.5.8) under a small font.
  if (s.columns[0]?.key === SELECTION_COLUMN_KEY) header.style.minHeight = '24px';
  // The list keeps the position itself when the font changes; the browser must not do it as well.
  container.style.overflowAnchor = 'none';
  return measureHeader(s);
}

function applyHeight<Row>(s: VListState<Row>, height: number): void {
  s.layout = constantRows(height);
  s.headerHeight = height;
  // The rows' offsets start below the header.
  s.layer.style.top = `${height}px`;
}

/** Give a list that has no rows yet its row height. */
export function mountRowHeight<Row>(s: VListState<Row>): void {
  applyHeight(s, sizeHeader(s, s.options.rowHeight) ?? UNMEASURED_ROW_HEIGHT);
}

/**
 * The scroll position from before the height changed. The browser has laid the page out with the new font
 * by now, but with the old rows: near the end, a header that shrank or a viewport that grew has pushed the
 * position back. The one seen last is then the user's.
 */
function positionBefore<Row>(s: VListState<Row>): number {
  const { clientHeight, scrollHeight, scrollTop } = s.container;
  return s.rowsMeasured && scrollTop + clientHeight >= scrollHeight - 1
    ? Math.max(scrollTop, s.scrollTop)
    : scrollTop;
}

/** Lay the rendered rows out again in place, with `height` for every row. */
function layoutAgain<Row>(s: VListState<Row>, height: number, scrollTop: number): void {
  const before = s.layout;
  finishReorderAnimations(s); // a slide moves between offsets of the old height
  const rendered = s.pool.filter(({ pos }) => pos.peek() >= 0).length;
  s.keptRows =
    s.entered === null && s.editing.peek() === null ? -Infinity : rendered - 1 - 2 * s.overscan;
  applyHeight(s, height);
  placeHosts(s);
  syncCount(s);
  s.container.scrollTop = carryOffset(before, s.layout, scrollTop);
  s.scrollTop = s.container.scrollTop;
  followViewport(s);
}

/** Change the row height of a list that shows rows. */
export function setRowHeight<Row>(s: VListState<Row>, rowHeight: number | string): void {
  const scrollTop = positionBefore(s);
  s.header.style.minHeight = '';
  const height = sizeHeader(s, rowHeight);
  if (height !== null && height !== s.headerHeight) layoutAgain(s, height, scrollTop);
}

/**
 * After a scroll or a report of the observer: whether the measured height changed, in which case the list
 * has followed it. A scroll asks too, because the event of a position the browser pushed back can come
 * before the observer's report.
 */
export function followRowHeight<Row>(s: VListState<Row>): boolean {
  if (!s.rowsMeasured) return false;
  const height = measureHeader(s);
  if (height === null) return false;
  if (height === s.headerHeight) {
    s.scrollTop = s.container.scrollTop;
    return false;
  }
  layoutAgain(s, height, positionBefore(s));
  return true;
}

/**
 * A web font loaded. Firefox leaves a length in `lh` as it was when the font is inherited, until the
 * element's own style changes, so the length is written once more.
 */
export function remeasureRowHeight<Row>(s: VListState<Row>): void {
  const { style } = s.header;
  const { height } = style;
  style.height = '';
  style.height = height;
  followRowHeight(s);
}
