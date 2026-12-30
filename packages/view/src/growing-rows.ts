// The `@statebloom/view/growing-rows` entry point: lists and tables with `rowHeight: 'auto'`, whose text
// wraps and whose rows are as high as their content. Few grids need it, so it is not in the entry of the
// list, and an application that wants it calls `enableGrowingRows()`. Design reasoning:
// packages/view/DESIGN.md, `growing-rows.ts`.
//
//   - A host has no height of its own, so the browser gives it that of its content. It is read once the row
//     has rendered, for all new rows together: one layout for each time that rows come into view.
//   - The heights go into the row model (virtual-list-growing-model.ts), and by `rowId` into a map that outlives a
//     change of the rows. A row that was not measured counts with the average of the others.
//   - A measured row is seldom as high as it counted, so the rows after it lie elsewhere. One row in view
//     keeps its place on the screen, and the scroll position takes up the difference (virtual-list-scroll.ts).
//   - A `ResizeObserver` on the rendered rows and the header finds what changes later: content that arrives
//     late, an open editor, the width, the font. The kept heights are dropped when the text is laid out
//     differently.
import { effect, signal, unowned, untrack } from './signals.js';
import { growingRows, type GrowingRows } from './virtual-list-growing-model.js';
import { carryOffset, computeScrollAdjustment } from './virtual-list-layout.js';
import {
  keepRows,
  provideRowGrowth,
  type RowGrowth,
  setHeaderHeight,
  UNMEASURED_ROW_HEIGHT,
} from './virtual-list-row-height.js';
import { followViewport, placeHosts, renderRows } from './virtual-list-rows.js';
import { WHITE_SPACE } from './virtual-list-scaffold.js';
import {
  coveredHeight,
  emitWindow,
  isAtStart,
  rowAt,
  viewportHeight,
  type PoolEntry,
  type VirtualListState,
} from './virtual-list-state.js';

/** An empty row still has a line, and a row is a target of at least 24 px (WCAG 2.5.8). */
const LEAST_HEIGHT = 'max(24px, 1lh)';

/** The height of a row, rounded up to a whole pixel so that offsets stay exact; 0 while it has no box. The
 * used value of `height`, which a running transform does not change. */
const heightOf = (row: HTMLElement): number =>
  Math.ceil(Number.parseFloat(getComputedStyle(row).height)) || 0;

/** Let `row` have the height of its content. */
function grow({ style }: HTMLElement): void {
  style.boxSizing = 'border-box';
  style.height = '';
  style.minHeight = LEAST_HEIGHT;
}

/** What the height of a text depends on beside the text: the widths of the columns and the font. */
function textLayout(header: HTMLElement): string {
  const style = getComputedStyle(header);
  const root = getComputedStyle(header.ownerDocument.documentElement);
  return [
    style.gridTemplateColumns,
    style.fontFamily,
    style.fontSize,
    style.fontWeight,
    style.lineHeight,
    style.letterSpacing,
    style.wordSpacing,
    root.fontSize,
  ].join();
}

/** Let the rows of `s` grow. It has the header and no rows, or rows of one height. */
function mountRowGrowth<Row>(s: VirtualListState<Row>, rowId: (row: Row) => string): RowGrowth {
  const { container, header } = s;
  const { overflowWrap } = container.style;
  const fonts = container.ownerDocument.fonts as FontFaceSet | undefined;
  let heights = new Map<string, number>();
  let { count } = s;
  let rows: GrowingRows;
  /** The ids of the rows that were rendered and measured when the list last came to rest. */
  let shown = new Set<string>();
  /** What each host showed when it was measured. */
  const measured = new WeakMap<HTMLElement, Row>();
  /** The row to keep in view while the position is still `offset`. */
  let aim: { readonly offset: number; readonly rank: number } | null = null;
  let laidOut = '';
  let frame = 0;
  /** Whether rows were found to have another height, and the host may have to load others. */
  let corrected = false;

  /** The entries that show a row. */
  const rendered = (): PoolEntry<Row>[] => s.pool.filter(({ data }) => data.peek() !== null);

  /** Read the height of the header. Returns whether it is another. */
  const measureHeader = (): boolean => {
    const height = heightOf(header) || s.headerHeight || UNMEASURED_ROW_HEIGHT;
    if (height === s.headerHeight) return false;
    setHeaderHeight(s, height);
    return true;
  };

  /** The rows have the heights in `rows` now, and what is in view lies at `offset`. */
  const move = (offset: number): void => {
    const now = s.scroll.offset;
    s.layout = rows;
    // By whole pixels, or the rows would not be drawn sharp.
    s.scroll.resize(rows.offsetOf(s.count), now + Math.round(offset - now));
  };

  /** The aim, if the list has not scrolled since. */
  const aimAt = (offset: number): number | null => (aim?.offset === offset ? aim.rank : null);

  /**
   * Take over the heights of the rows in `entries`, and with `anew` forget all others. Returns whether
   * anything is drawn at another place, so that other rows may be in view.
   */
  const measure = (entries: readonly PoolEntry<Row>[], anew = false): boolean => {
    const offset = s.scroll.now();
    const start = isAtStart(s, offset);
    const aimed = aimAt(offset);
    const read = new Map<number, number>();
    const ids = new Map<number, string>();
    for (const { data, host, pos } of entries) {
      const height = heightOf(host);
      const row = data.peek();
      if (height === 0 || row === null) continue; // a hidden grid
      measured.set(host, row);
      read.set(pos.peek(), height);
      ids.set(pos.peek(), rowId(row));
    }
    if (read.size > 0) laidOut ||= textLayout(header);
    const taller = measureHeader();
    const isKept = (rank: number): boolean => {
      const height = read.get(rank);
      return height === undefined || (rows.isMeasured(rank) && rows.heightOf(rank) === height);
    };
    let next = offset;
    const changes = anew || ![...read.keys()].every(isKept);
    if (changes) {
      // The first row that was on the screen before keeps its place: its bottom edge, or its top edge when
      // that is in view, since a row above can have been measured only now. At the start of the list the
      // first row does, also below a header. Without such a row the list has jumped, and stays at its end if it
      // is there.
      const end = offset + viewportHeight(s) - coveredHeight(s);
      let anchor = rows.rankAt(offset);
      let top = rows.offsetOf(anchor);
      const first = { rank: anchor, top };
      while (offset > 0 && top < end && anchor < s.count) {
        const row = rowAt(s, anchor);
        if (row !== null && shown.has(rowId(row)) && (top >= offset || isKept(anchor))) break;
        top += rows.heightOf(anchor);
        anchor += 1;
      }
      const extent = rows.offsetOf(s.count);
      const share = (offset - first.top) / rows.heightOf(first.rank);
      if (anew) {
        heights.clear();
        rows = growingRows(s.count, rows.heightOf(Infinity));
      }
      for (const [rank, height] of read) {
        rows.measure(rank, height);
        heights.set(ids.get(rank)!, height);
      }
      rows.average();
      if (offset <= 0) next = offset;
      else if (top < end && anchor < s.count) next = offset + rows.offsetOf(anchor) - top;
      else if (end >= extent - 1) next = offset + rows.offsetOf(s.count) - extent;
      else next = rows.offsetOf(first.rank) + share * rows.heightOf(first.rank);
    }
    if (taller && start) next = -s.headerHeight;
    if (aimed !== null) {
      next =
        computeScrollAdjustment(aimed, next, viewportHeight(s), coveredHeight(s), rows) ?? next;
    }
    // Compared with what the position is now: a header that scrolls and has another height has moved it.
    if (changes || Math.abs(next - s.scroll.offset) >= 1) move(next);
    if (changes) placeHosts(s);
    aim = aimed === null ? null : { offset: s.scroll.offset, rank: aimed };
    return changes || taller || s.scroll.offset !== offset;
  };

  /** After rows rendered: measure those that are new, and render again until the rows in view are all
   * measured. It ends, because each round has a row that was not. */
  const settle = (): void => {
    const fresh = rendered().filter(
      ({ data, host, pos }) => measured.get(host) !== data.peek() || !rows.isMeasured(pos.peek())
    );
    if ((fresh.length > 0 || aim !== null) && measure(fresh)) {
      corrected = true;
      renderRows(s);
      return;
    }
    if (fresh.length === 0 && !corrected) return;
    shown = new Set(rendered().map(({ data }) => rowId(data.peek()!)));
    if (!corrected) return;
    corrected = false;
    // Later: the host may answer at once, and the list can be in the middle of taking its rows.
    queueMicrotask(() => {
      if (s.growth === growth) emitWindow(s);
    });
  };
  // An effect, because rows that are assigned inside a `batch()` render when it ends. It was told after
  // them, so it runs after them.
  const renders = signal(0);
  const stop = unowned(() =>
    effect(() => {
      if (renders() > 0) untrack(settle);
    })
  );

  const renderLater = (): void => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      followViewport(s);
    });
  };

  /** The browser laid rows or the header out again, or with `anew` every text. */
  const follow = (anew = false): void => {
    if (heightOf(header) === 0) return; // a hidden grid
    const before = laidOut;
    laidOut = textLayout(header);
    anew ||= before !== '' && before !== laidOut;
    keepRows(s);
    if (measure(rendered(), anew)) renderLater();
  };
  // Missing in an environment without layout, as `fonts` is.
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => follow()) : null;
  const onFontLoaded = (): void => follow(true);

  const addHost = (host: HTMLElement): void => {
    grow(host);
    observer?.observe(host);
  };

  const growth: RowGrowth = {
    addHost,
    aim(rank) {
      aim = { offset: s.scroll.now(), rank };
    },
    dispose() {
      cancelAnimationFrame(frame);
      stop();
      observer?.disconnect();
      fonts?.removeEventListener('loadingdone', onFontLoaded);
      s.scroll.track(false);
      container.style.overflowWrap = overflowWrap;
      container.style.removeProperty(WHITE_SPACE);
      for (const { style } of [header, ...s.pool.map(({ host }) => host)]) {
        style.boxSizing = '';
        style.minHeight = '';
      }
    },
    follow(prev, next) {
      const prevEnd = prev.start + prev.length;
      const end = Math.min(prevEnd, next.start + next.length);
      let moved = next.count !== count;
      for (let rank = Math.max(prev.start, next.start); !moved && rank < end; rank++) {
        const was = prev.idByRank.get(rank);
        const now = next.idByRank.get(rank);
        moved = was !== undefined && now !== undefined && was !== now;
      }
      // Another window of the same rows leaves every row at its rank.
      if (!moved) return;
      const offset = s.scroll.now();
      const aimed = aimAt(offset);
      // The rows in view stay where they are when others came or went above them. In another order there
      // is no such place, and the list stays at the same rank.
      let anchor: { readonly from: number; readonly to: number } | null = null;
      if (offset > 0) {
        for (let from = rows.rankAt(offset); from < prevEnd; from++) {
          const id = prev.idByRank.get(from);
          const to = id === undefined ? undefined : next.rankById.get(id);
          if (to === undefined) continue;
          if (anchor !== null) {
            if (to - from !== anchor.to - anchor.from) anchor = null;
            break;
          }
          anchor = { from, to };
        }
      }
      // Rows that are gone would pile up in a grid that is open for long.
      if (heights.size > next.count) {
        heights = new Map([...heights].filter(([id]) => next.rankById.has(id)));
      }
      const before = rows;
      count = next.count;
      rows = growingRows(count, before.heightOf(Infinity));
      for (const [id, height] of heights) {
        const rank = next.rankById.get(id);
        if (rank !== undefined) rows.measure(rank, height);
      }
      rows.average();
      move(
        anchor === null
          ? carryOffset(before, rows, offset)
          : rows.offsetOf(anchor.to) + offset - before.offsetOf(anchor.from)
      );
      // The aim is at a row, not at a rank: it ends when that row is gone, and when the row left the others
      // in view for another place, where the list does not go.
      aim = null;
      if (aimed === null) return;
      const rank = anchor === null ? aimed : aimed + anchor.to - anchor.from;
      const id = prev.idByRank.get(aimed);
      if (rank < count && (id === undefined || next.rankById.get(id) === rank)) {
        aim = { offset: s.scroll.offset, rank };
      }
    },
    page(down) {
      const from = s.selected.peek();
      const height = viewportHeight(s) - coveredHeight(s);
      const edge = (): number => (down ? rows.offsetOf(from) : rows.offsetOf(from + 1) - height);
      // Bring the page into view first, so that its rows are measured.
      aim = null;
      for (let last = Number.NaN, next = edge(); next !== last; last = next, next = edge()) {
        s.scroll.to(next);
        renderRows(s);
      }
      if (down) return Math.max(1, rows.rankAt(edge() + height) - from);
      const at = rows.rankAt(edge());
      // To the row before the first that fits whole.
      return Math.max(1, from - (rows.offsetOf(at) < edge() ? at : at - 1));
    },
    rendered: () => renders.set(renders.peek() + 1),
    renderLater,
  };

  const offset = s.scroll.now();
  const start = isAtStart(s, offset);
  const before = s.layout;
  grow(header);
  container.style.overflowWrap = 'anywhere';
  container.style.setProperty(WHITE_SPACE, 'normal');
  s.scroll.track(true);
  measureHeader();
  rows = growingRows(count, s.headerHeight);
  if (start) move(-s.headerHeight);
  else move(count === 0 ? offset : carryOffset(before, rows, offset));
  for (const { host } of s.pool) addHost(host);
  observer?.observe(header);
  fonts?.addEventListener('loadingdone', onFontLoaded);
  return growth;
}

/**
 * Let lists and tables with `rowHeight: 'auto'` (`row-height="auto"`) have rows that are as high as their
 * text. Call it once, before the first of them is created. Without it their rows have one height, and a
 * development build says so (SB411).
 */
export function enableGrowingRows(): void {
  provideRowGrowth(mountRowGrowth);
}
