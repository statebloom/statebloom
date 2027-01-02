// The row height of a virtual list: a number of pixels, or a CSS length that follows the font.
//
// A length is written on the header row, and the height the browser gives it, rounded up to a whole
// pixel, is the height of every row. So there is no element for measuring, and the arithmetic of the row
// model stays exact. The list's `ResizeObserver` watches the header row, which reports a change of
// the root font size, of the grid's own font or line height, and of a web font that loads. With a number
// nothing is measured or listened to.
//
// A change of height keeps the rows, their cells and what has focus in them. The row at the top stays
// there, scrolled by the same share of its height, unless the end of the list no longer reaches that far.
//
// With `'auto'` each row has a height of its own. Few pages use that, so its code is in growing-rows.ts,
// which this module does not import: an application that wants it hands it over (`provideRowGrowth`).
import { ROW_GROWTH_SETUP, ROW_HEIGHT_LENGTH } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import type { WindowIdentity } from './virtual-list-identity.js';
import { carryOffset, constantRows } from './virtual-list-layout.js';
import {
  finishReorderAnimations,
  followViewport,
  placeHosts,
  syncCount,
} from './virtual-list-rows.js';
import { countLeading, hasHandleLast } from './virtual-list-scaffold.js';
import {
  gridTag,
  isAtStart,
  type PoolEntry,
  stickHeader,
  type VirtualListState,
} from './virtual-list-state.js';

/** What a list calls on the code that measures its rows, `mountRowGrowth` in growing-rows.ts. */
export interface RowGrowth {
  /** A host has been made for rows: let it have the height of its content. */
  addHost(host: HTMLElement): void;
  /** Keep the row at `rank` in view while rows are measured, until the list scrolls. */
  aim(rank: number): void;
  /** Let go of the list, whose rows get one height or go away. */
  dispose(): void;
  /** The rows or their count changed from `prev` to `next` and are still to be rendered. */
  follow(prev: WindowIdentity, next: WindowIdentity): void;
  /** How many rows a page is from the cursor on, down or up: at least 1. */
  page(down: boolean): number;
  /** Rows were assigned to hosts, which may render them only at the end of a batch. */
  rendered(): void;
  /** Render the rows in view in the next frame: a `ResizeObserver` must not change sizes it observes. */
  renderLater(): void;
}
type MountRowGrowth = <Row>(s: VirtualListState<Row>, rowId: (row: Row) => string) => RowGrowth;

/** The most rows that can grow. */
export const MAX_GROWING_ROWS = 1_000_000;

let mountGrowth: MountRowGrowth | undefined;

/** Let the lists created from now on have rows that grow. */
export function provideRowGrowth(mount: MountRowGrowth): void {
  mountGrowth = mount;
}

/** The height rows have until the header row has a box to measure: in a hidden grid, or without layout. */
export const UNMEASURED_ROW_HEIGHT = 36;

/** The height used in place of a length that cannot be measured: one line and room around it. */
const FALLBACK_LENGTH = 'calc(1lh + 0.75rem)';

// By container, which `sb-table` and `sb-virtual-list` keep when they create their list again.
const reportedLengths = new WeakSet<HTMLElement>();

function reportLength(container: HTMLElement, length: number | string): void {
  if (reportedLengths.has(container)) return;
  reportedLengths.add(container);
  const tag = gridTag(container);
  const height = typeof length === 'string' ? JSON.stringify(length) : length;
  emitDiagnostic({
    code: ROW_HEIGHT_LENGTH.code,
    message:
      `<${tag}> has the row height ${height}, which is no CSS length above zero, so ` +
      `its rows are ${FALLBACK_LENGTH} high. Fix: write a number of pixels, or a length with a unit ` +
      `and no percentage, such as '2.25rem' or '${FALLBACK_LENGTH}'. See: ${ROW_HEIGHT_LENGTH.url}.`,
    nodeName: tag,
    severity: 'warn',
  });
}

// not-ui-text: a diagnostic
const GROWTH_PROBLEMS = {
  count: [
    'has more than 1,000,000 rows, too many to measure',
    'give it fewer rows, or set another rowHeight',
  ],
  module: [
    'needs code that the page has not loaded',
    "call enableGrowingRows() from '@statebloom/view/growing-rows' before the grid is created",
  ],
  rowId: ['has no rowId to keep the height of each row by', 'pass rowId: (row) => row.id'],
} as const;
const reportedGrowth = new WeakSet<HTMLElement>();

function reportGrowth(container: HTMLElement, problem: keyof typeof GROWTH_PROBLEMS): void {
  if (reportedGrowth.has(container)) return;
  reportedGrowth.add(container);
  const tag = gridTag(container);
  const [cause, fix] = GROWTH_PROBLEMS[problem];
  emitDiagnostic({
    code: ROW_GROWTH_SETUP.code,
    message:
      `<${tag}> has the row height 'auto' but ${cause}, so its rows are ${FALLBACK_LENGTH} high and ` +
      `cut long text. Fix: ${fix}. See: ${ROW_GROWTH_SETUP.url}.`,
    nodeName: tag,
    severity: 'warn',
  });
}

// As in virtual-list-input.ts: only the bare `process.env.NODE_ENV` read folds in a production bundle, and
// with no `process` at all the page takes the development posture.
let lengthReport: typeof reportLength | undefined;
let growthReport: typeof reportGrowth | undefined;
try {
  if (process.env.NODE_ENV !== 'production') {
    lengthReport = reportLength;
    growthReport = reportGrowth;
  }
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  lengthReport = reportLength;
  growthReport = reportGrowth;
}

/** The height of the header row, rounded up to a whole pixel, or null while it has no box. */
function measureHeader<Row>({ container, header }: VirtualListState<Row>): number | null {
  if (header.getClientRects().length === 0) return null;
  // The used value of `height`, without the border a theme may add and whatever transform is running.
  // A browser answers in pixels. A DOM without layout (happy-dom) does not, which says nothing about
  // the length.
  const height = (): number => Math.ceil(Number.parseFloat(getComputedStyle(header).height));
  if (height() <= 0) {
    lengthReport?.(container, header.style.height);
    header.style.height = FALLBACK_LENGTH;
  }
  return height() || null;
}

/** Let the rows grow when `rowHeight` says so and the list can. Returns whether they do. */
function growRows<Row>(s: VirtualListState<Row>, rowHeight: number | string): boolean {
  if (rowHeight !== 'auto') return false;
  const { rowId } = s.options;
  if (mountGrowth === undefined) growthReport?.(s.container, 'module');
  else if (rowId === undefined) growthReport?.(s.container, 'rowId');
  else if (s.count > MAX_GROWING_ROWS) growthReport?.(s.container, 'count');
  else {
    s.rowsMeasured = false;
    s.growth = mountGrowth(s, rowId);
  }
  return s.growth !== null;
}

/** Write `length` on the header row. Returns the height of the rows, or null while it is unknown. */
function sizeHeader<Row>(s: VirtualListState<Row>, length: number | string): number | null {
  const { container, header } = s;
  // Rows that cannot grow; `growRows` has said why.
  const rowHeight = length === 'auto' ? FALLBACK_LENGTH : length;
  s.rowsMeasured = !(typeof rowHeight === 'number' && rowHeight > 0 && rowHeight < Infinity);
  if (!s.rowsMeasured) {
    header.style.height = `${rowHeight}px`;
    return rowHeight as number;
  }
  // `outline-offset` takes a length and nothing else: no percentage and no keyword such as `auto`.
  const valid =
    typeof rowHeight === 'string' &&
    (typeof CSS === 'undefined' || CSS.supports('outline-offset', rowHeight));
  if (!valid) lengthReport?.(container, rowHeight);
  header.style.height = valid ? rowHeight : FALLBACK_LENGTH;
  // A checkbox or handle fills its cell, and stays a target of 24 by 24 px (WCAG 2.5.8) under a small font.
  if (countLeading(s.columns) > 0 || hasHandleLast(s.columns)) header.style.minHeight = '24px';
  // The list keeps the position itself when the font changes; the browser must not do it as well.
  container.style.overflowAnchor = 'none';
  return measureHeader(s);
}

/** The header is `height` pixels high now. */
export function setHeaderHeight<Row>(s: VirtualListState<Row>, height: number): void {
  s.headerHeight = height;
  // The rows' offsets start below the header.
  s.layer.style.top = `${height}px`;
  stickHeader(s);
}

function applyHeight<Row>(s: VirtualListState<Row>, height: number): void {
  s.layout = constantRows(height);
  setHeaderHeight(s, height);
}

/** Give a list that has no rows yet its row height. */
export function mountRowHeight<Row>(s: VirtualListState<Row>): void {
  const { rowHeight } = s.options;
  if (!growRows(s, rowHeight)) applyHeight(s, sizeHeader(s, rowHeight) ?? UNMEASURED_ROW_HEIGHT);
}

/** Whether the browser can scroll no further down. */
const isAtEnd = ({ clientHeight, scrollHeight, scrollTop }: HTMLElement): boolean =>
  scrollTop + clientHeight >= scrollHeight - 1;

/**
 * The scroll position from before the height changed. The browser has laid the page out with the new font
 * by now, but with the old rows: near the end, a header that shrank or a viewport that grew has pushed the
 * position back. The one seen last is then the user's.
 */
function positionBefore<Row>(s: VirtualListState<Row>): number {
  const seen = s.scroll.offset;
  const now = s.scroll.now();
  return s.rowsMeasured && isAtEnd(s.container) ? Math.max(now, seen) : now;
}

/** Go on rendering as many rows as now while a cell has focus or an open editor: see
 * {@link VirtualListState.keptRows}. */
export function keepRows<Row>(s: VirtualListState<Row>): void {
  const isShown = ({ pos }: PoolEntry<Row>): boolean => pos.peek() >= 0;
  s.keptRows =
    s.entered === null && s.editing.peek() === null
      ? -Infinity
      : s.pool.filter(isShown).length - 1 - 2 * s.overscan;
}

/** Lay the rendered rows out again in place, with `height` for every row. */
function layoutAgain<Row>(s: VirtualListState<Row>, height: number, offset: number): void {
  const before = s.layout;
  const start = isAtStart(s, offset);
  finishReorderAnimations(s); // a slide moves between offsets of the old height
  keepRows(s);
  applyHeight(s, height);
  placeHosts(s);
  syncCount(s);
  s.scroll.to(start ? -s.headerHeight : carryOffset(before, s.layout, offset));
  followViewport(s);
}

/** Change the row height of a list that shows rows. */
export function setRowHeight<Row>(s: VirtualListState<Row>, rowHeight: number | string): void {
  const { growth } = s;
  if (growth && rowHeight === 'auto' && s.count <= MAX_GROWING_ROWS) return;
  const offset = positionBefore(s);
  growth?.dispose();
  s.growth = null;
  s.header.style.minHeight = '';
  if (growRows(s, rowHeight)) {
    finishReorderAnimations(s);
    keepRows(s);
    placeHosts(s);
    followViewport(s);
    return;
  }
  const height = sizeHeader(s, rowHeight) ?? (growth && UNMEASURED_ROW_HEIGHT);
  if (height !== null && (growth || height !== s.headerHeight)) layoutAgain(s, height, offset);
}

/** Tell the code that measures rows of other rows or another count, or go on without it when they are too
 * many. */
export function followGrowth<Row>(
  s: VirtualListState<Row>,
  prev: WindowIdentity,
  next: WindowIdentity
): void {
  if (s.growth && s.count > MAX_GROWING_ROWS) setRowHeight(s, 'auto');
  else s.growth?.follow(prev, next);
}

/** After a report of the observer: whether the measured height changed, in which case the list has followed
 * it. */
export function followRowHeight<Row>(s: VirtualListState<Row>): boolean {
  if (!s.rowsMeasured) return false;
  const height = measureHeader(s);
  if (height === null || height === s.headerHeight) return false;
  layoutAgain(s, height, positionBefore(s));
  return true;
}

/**
 * {@link followRowHeight} after a scroll, whose event can come before the observer's report when the browser
 * pushed the position back for the new height. It does so only at the end of the range, so no other scroll
 * measures.
 */
export const followPushedPosition = <Row>(s: VirtualListState<Row>): boolean =>
  s.rowsMeasured && isAtEnd(s.container) && followRowHeight(s);

/**
 * A web font loaded. Firefox leaves a length in `lh` as it was when the font is inherited, until the
 * element's own style changes, so the length is written once more.
 */
export function remeasureRowHeight<Row>(s: VirtualListState<Row>): void {
  const { style } = s.header;
  const { height } = style;
  style.height = '';
  style.height = height;
  followRowHeight(s);
}
