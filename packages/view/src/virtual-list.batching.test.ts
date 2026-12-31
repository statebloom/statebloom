// Torn-render coverage: the per-row rendering effect (`makeEntry`'s `effect(() => {...})`) reads
// `entry.pos`, `entry.data`, `selected()`, `selection()`, `editing()` and on every run re-renders
// the whole row. Several gesture functions and `renderWindow` make more than one signal write;
// unbatched, a single gesture or scroll would flush the affected rows' effect more than once, with
// a torn intermediate render (new selection against the old cursor; the old row's data at the new
// position). `batch()` (./signals.js) coalesces every write inside its callback into a single flush
// at the end, so each affected row renders exactly once per gesture.
//
// Technique (mirrors `virtual-list.perf.test.ts`'s header comment): a row's per-row effect calls
// every column `cell` on each render, so counting `cell` invocations — filtered to a specific row's
// identity — counts exactly how many times that row's effect ran for a given gesture.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { type VirtualListColumn, type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
  title: string;
}

const ROW_H = 20;
let container: HTMLElement;
// Undisposed instances leave their per-row effects and container listeners live for the rest of
// the file; disposing in afterEach keeps each test's VirtualList fully torn down.
let currentList: VirtualList<Row> | undefined;

function mkRows(start: number, n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({ id: `t${start + i}`, title: `Task ${start + i}` }));
}

const reset = (start: number, rows: Row[], count: number): ProjectionDelta<Row> => ({
  kind: 'reset',
  result: { rows, start, count },
});

afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  container?.remove();
});

/** Mounts a list whose two column `cell`s are spies that still return real content, so counting
 * spy invocations for a given row id counts exactly how many times that row's render effect ran. */
function mountWithCellSpies(opts: Partial<Parameters<typeof createVirtualList<Row>>[0]> = {}) {
  const idCell = vi.fn((r: Row) => r.id);
  const titleCell = vi.fn((r: Row) => r.title);
  const columns: VirtualListColumn<Row>[] = [
    { key: 'id', cell: idCell },
    { key: 'title', cell: titleCell },
  ];
  container = document.createElement('div');
  container.style.height = `${opts.viewportHeight ?? 100}px`;
  document.body.append(container);
  const list = createVirtualList<Row>({
    container,
    rowHeight: ROW_H,
    columns,
    viewportHeight: 100,
    overscan: 2,
    ...opts,
  });
  currentList = list;
  return { idCell, list, titleCell };
}

describe('VirtualList — batched multi-write gestures render each row once', () => {
  it('toggleSelection renders the newly selected/cursor row and the previously-cursored row exactly once', () => {
    // A viewport tall enough for all six rows: a data window larger than the viewport needs is cut
    // to the viewport's rows, and row 0 must stay rendered for this count.
    const { idCell, list } = mountWithCellSpies({ overscan: 0, viewportHeight: 200 });
    list.apply(reset(0, mkRows(0, 6), 6));

    idCell.mockClear();
    list.toggleSelection(5); // selection.set(...) then moveCursor(5) -> selected.set(5)

    const callsFor = (id: string): number =>
      idCell.mock.calls.filter(([row]) => row.id === id).length;
    // Unbatched, selection.set would flush row 5's effect once (new selection, old cursor) and
    // moveCursor's selected.set would flush it again (new selection, new cursor) — 2 renders.
    // batch() coalesces both writes into a single flush: exactly 1 render.
    expect(callsFor('t5')).toBe(1);
    // Row 0 was the previous cursor; `selected()` changing away from it also re-runs its effect.
    expect(callsFor('t0')).toBe(1);
  });

  it('selectRange renders the range-head and the previous-cursor row exactly once', () => {
    const { idCell, list } = mountWithCellSpies({ overscan: 0 });
    list.apply(reset(0, mkRows(0, 8), 8));
    list.selectIndex(5); // anchor at 5

    idCell.mockClear();
    list.selectRange(2); // selection.set(band 2..5) then moveCursor(2) -> selected.set(2)

    const callsFor = (id: string): number =>
      idCell.mock.calls.filter(([row]) => row.id === id).length;
    expect(callsFor('t2')).toBe(1); // new cursor / range head
    expect(callsFor('t5')).toBe(1); // was cursor, now inside the band but not the head
  });

  it('renderWindow renders each shifted row exactly once on a scroll (not old-data-at-new-pos then new-data)', () => {
    const idCell = vi.fn((r: Row) => r.id);
    const titleCell = vi.fn((r: Row) => r.title);
    const columns: VirtualListColumn<Row>[] = [
      { key: 'id', cell: idCell },
      { key: 'title', cell: titleCell },
    ];
    container = document.createElement('div');
    document.body.append(container);
    // `list` is referenced inside onWindowChange, which only fires on a later scroll (never during
    // construction), so the const self-reference is safe and satisfies prefer-const.
    const list: VirtualList<Row> = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 120, // 5 rows visible (after the sticky header's 1-row offset)
      overscan: 0,
      // The list itself never refills its own window — the host does, in response to
      // onWindowChange (a real scroll only reports the new range; this callback exercises the
      // actual scroll -> emitWindow -> onWindowChange -> apply({kind:'window'}) -> renderWindow
      // path a real consumer wires up).
      onWindowChange: (start, end) => {
        list.apply({ kind: 'window', start, rows: mkRows(start, end - start) });
      },
    });
    currentList = list;
    list.apply(reset(0, mkRows(0, 5), 1000)); // window [0,5)

    idCell.mockClear();
    titleCell.mockClear();
    // Advances the window one row (to [1,7), one row wider than seeded: the bottom on-screen row is
    // requested): every pooled row keeps its pool slot but gets both a new position and new
    // data — a full-window shift-by-one.
    container.scrollTop = 20; // one row -> computeVisibleRange start = 1
    container.dispatchEvent(new Event('scroll'));

    // 6 shifted rows x 2 columns = 12 total cell invocations once batched. Unbatched,
    // renderWindow's `entry.pos.set` then `entry.data.set` per entry would double this to 24 (each
    // entry rendering once with its new position and stale data, then again with new data).
    expect(idCell.mock.calls.length + titleCell.mock.calls.length).toBe(12);
  });
});
