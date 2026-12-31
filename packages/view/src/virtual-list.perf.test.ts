// Render-apply complexity guard for the owned renderer ("render apply"). The
// recycled pool + one-effect-per-row + signal dedupe (`Object.is` in ./signals) mean a coalesced
// patch frame re-renders only the rows whose data actually changed — O(changed rows), not O(window)
// or O(count). A regression to a full-window or full-count re-render storm (e.g. losing the dedupe,
// or rebuilding the pool every frame) is the perf failure mode this guards.
//
// It asserts render *work* (cell-render invocations) rather than wall-clock ms on purpose: the count
// is deterministic and environment-independent, so the DOM's op cost and a busy CI runner
// cannot flake it, while a genuine O(count) regression still fails the unit gate that introduces it.
// No frame time is measured here: wall-clock timing does not belong in this DB-free unit gate.
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { ProjectionDelta, RowPatch } from '@statebloom/boundaries';
import type { SelectionChangeDetail } from './grid-view.js';
import { defineTable } from './table-element.js';
import { applyTableQuery } from './table-query.js';
import { type TableColumn, createTable } from './table.js';
import { defineVirtualList, type VirtualListElement } from './virtual-list-element.js';
import {
  type VirtualListColumn,
  type VirtualList,
  type VirtualListOptions,
  createVirtualList,
} from './virtual-list.js';

const ROW_H = 20;
const COUNT = 25_000;
const WINDOW = 64;
const CHANGES_PER_FRAME = 16;

interface Row {
  id: string;
  title: string;
}

let container: HTMLElement;
// Undisposed instances leave their per-row effects and container listeners live for the rest of
// the file; disposing in afterEach keeps each test's VirtualList fully torn down.
let currentList: VirtualList<Row> | undefined;
let destroyTable: (() => void) | undefined;
afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  destroyTable?.();
  destroyTable = undefined;
  container?.remove();
});

describe('VirtualList — render-apply is O(changed rows)', () => {
  it('re-renders only the changed rows on a coalesced patch frame, not the whole window or count', () => {
    // Count cell renders: a row's per-row effect calls every column `cell` when (and only when)
    // its data signal changes, so this tracks exactly how many rows actually re-rendered.
    let cellRenders = 0;
    const columns: VirtualListColumn<Row>[] = [
      {
        key: 'id',
        cell: (r) => {
          cellRenders++;
          return r.id;
        },
      },
      {
        key: 'title',
        cell: (r) => {
          cellRenders++;
          return r.title;
        },
      },
    ];
    const mkRows = (start: number, n: number): Row[] =>
      Array.from({ length: n }, (_, i) => ({ id: `t${start + i}`, title: `Task ${start + i}` }));

    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: WINDOW * ROW_H,
      overscan: 2,
    });
    currentList = list;
    list.apply({ kind: 'reset', result: { rows: mkRows(0, WINDOW), start: 0, count: COUNT } });

    // One coalesced frame: 16 fine-grained edits scattered across distinct visible rows. Each edit
    // is a fresh row object at the same position, so only those rows' data signals change.
    cellRenders = 0;
    const changes: RowPatch<Row>[] = Array.from({ length: CHANGES_PER_FRAME }, (_, i) => {
      const pos = (i * 3) % WINDOW; // 16 distinct positions within the window
      return { pos, row: { id: `t${pos}`, title: `Edit ${i}` } };
    });
    const delta: ProjectionDelta<Row> = { kind: 'patch', count: COUNT, changes };
    list.apply(delta);

    // Exactly the changed rows re-render, each across all columns — independent of WINDOW (64) and
    // COUNT (25k). An O(window) or O(count) regression makes this strictly larger and fails here.
    expect(cellRenders).toBe(CHANGES_PER_FRAME * columns.length);
  });
});

describe('VirtualList — render work per interaction', () => {
  // A 600px viewport with the default overscan 8: 29 visible rows + 8 on each side = 45-row window.
  const VIEWPORT = 600;
  const all: Row[] = Array.from({ length: COUNT }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` }));

  function mount(): { rendered: string[]; windows: Array<[number, number]> } {
    const rendered: string[] = [];
    const windows: Array<[number, number]> = [];
    const columns: VirtualListColumn<Row>[] = [
      {
        key: 'title',
        cell: (r) => {
          rendered.push(r.id);
          return r.title;
        },
      },
    ];
    container = document.createElement('div');
    container.style.height = `${VIEWPORT}px`;
    document.body.append(container);
    const list: VirtualList<Row> = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: VIEWPORT,
      rowId: (r) => r.id,
      // An in-memory source: every window request is answered with the same row objects.
      onWindowChange: (start, end) => {
        windows.push([start, end]);
        list.apply({ kind: 'reset', result: { rows: all.slice(start, end), start, count: COUNT } });
      },
    });
    currentList = list;
    list.apply({ kind: 'reset', result: { rows: all.slice(0, 45), start: 0, count: COUNT } });
    rendered.length = 0;
    windows.length = 0;
    return { rendered, windows };
  }

  it('ArrowDown re-renders only the two rows whose cursor state changed', () => {
    const { rendered } = mount();
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(rendered.sort()).toEqual(['t0', 't1']); //
  });

  it('scrolling re-renders only the rows that entered the window', () => {
    const { rendered, windows } = mount();
    container.scrollTop = 10 * ROW_H; // start = floor(200 / 20) - 8 = 2 → window [2, 48)
    container.dispatchEvent(new Event('scroll'));
    expect(windows).toEqual([[2, 48]]);
    // Seeded [0, 45); the window is now [2, 48): rows 45 to 47 enter, nothing else re-renders.
    expect(rendered).toEqual(['t45', 't46', 't47']); //
    // The recycled host joined the end of the DOM order, so reading order still follows rank.
    const ranks = [...container.querySelectorAll<HTMLElement>('[data-rowindex]')].map((el) =>
      Number(el.dataset.rowindex)
    );
    expect(ranks).toEqual(Array.from({ length: 46 }, (_, i) => i + 2));
  });

  it('scroll events that do not change the visible range do not re-request the window', () => {
    const { windows } = mount();
    for (let px = 0; px < 10; px++) {
      container.scrollTop = 400 + px; // ten events, all inside the same row
      container.dispatchEvent(new Event('scroll'));
    }
    expect(windows).toHaveLength(1); //
  });
});

describe('VirtualList — DOM work is bounded by the viewport, not the data', () => {
  const N = 10_000;
  const rows: Row[] = Array.from({ length: N }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` }));
  const shownRanks = (): number[] =>
    [...container.querySelectorAll<HTMLElement>('[data-rowindex]')]
      .filter((el) => el.style.display !== 'none')
      .map((el) => Number(el.dataset.rowindex));

  it('the in-memory table recipe renders only the viewport, and scrolling shows the right rows', () => {
    let cellCalls = 0;
    const columns: TableColumn<Row>[] = [
      {
        key: 'title',
        header: 'Title',
        sortable: true,
        value: (r) => r.title,
        cell: (r) => {
          cellCalls++;
          return r.title;
        },
      },
    ];
    container = document.createElement('div');
    container.style.height = '400px';
    document.body.append(container);
    const table = createTable<Row>({
      caption: 'Tasks',
      columns,
      container,
      rowHeight: ROW_H,
      // Below the 20px header, 19 rows fill the 380px, and up to 20 show at once when the scroll is
      // not row-aligned: 20 visible + overscan 8 on each side = 36 hosts at most.
      viewportHeight: 400,
      rowId: (r) => r.id,
    });
    destroyTable = () => table.dispose();
    // Exactly the documented in-memory recipe: the whole result, no onWindowChange.
    const next = applyTableQuery(rows, table.query, columns);
    table.apply({ result: { count: next.length, rows: next, start: 0 }, kind: 'reset' });

    const hosts = (): number => container.querySelectorAll('[data-rowindex]').length;
    expect(hosts()).toBeLessThanOrEqual(36); //
    expect(cellCalls).toBeLessThanOrEqual(36); //
    expect(shownRanks()).toEqual(Array.from({ length: 36 }, (_, i) => i));

    // Scroll so row 5000 is the first one on screen, with no host involved: the list re-slices
    // its own data, overscan included.
    container.scrollTop = 5000 * ROW_H;
    container.dispatchEvent(new Event('scroll'));
    expect(shownRanks()).toEqual(Array.from({ length: 36 }, (_, i) => 4992 + i)); //
    const row = container.querySelector<HTMLElement>('[data-rowindex="5000"]');
    expect(row?.textContent).toContain('Task 5000'); //
    expect(hosts()).toBeLessThanOrEqual(36); //
  });
});

describe('VirtualList — select-all costs the window, not the result', () => {
  const N = 50_000;
  const W = 45;
  const win = (start: number): Row[] =>
    Array.from({ length: W }, (_, i) => ({ id: `t${start + i}`, title: `Task ${start + i}` }));

  it('scrolling and live patches after Ctrl+A hand the host window-sized arrays', () => {
    let handed = 0;
    let lastIds: string[] | undefined;
    let lastAll: SelectionChangeDetail<Row>['all'];
    container = document.createElement('div');
    document.body.append(container);
    currentList = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns: [{ key: 'id', cell: (r) => r.id }],
      viewportHeight: 600,
      rowId: (r) => r.id,
      onSelectionChange: (ranks, rows, ids, all) => {
        handed += ranks.length + rows.length + (ids?.length ?? 0);
        lastIds = ids;
        lastAll = all;
      },
    });
    currentList.apply({ kind: 'reset', result: { rows: win(0), start: 0, count: N } });
    currentList.selectAll();
    handed = 0;
    // The user scrolls through 20 windows; the selection itself does not change.
    for (let i = 1; i <= 20; i++) {
      currentList.apply({ kind: 'reset', result: { rows: win(i * W), start: i * W, count: N } });
    }
    // A collaborator inserts a new row at the top of the window; every row below shifts down one.
    const inserted: Row = { id: 'new', title: 'New task' };
    currentList.apply({
      kind: 'patch',
      changes: [inserted, ...win(20 * W).slice(0, W - 1)].map((row, i) => ({
        pos: 20 * W + i,
        row,
      })),
      count: N + 1,
    });
    expect(handed).toBeLessThanOrEqual(21 * W * 2); //
    // The selection is the flag (every row, none excepted), and `ids` stays window-sized.
    expect(lastAll).toEqual({ except: [], pending: [] });
    expect(lastIds).toHaveLength(W);
    expect(currentList.selectedRanks).toHaveLength(N + 1); // built on demand
  });
});

describe('VirtualList — a field-edit patch costs its changes, not the window', () => {
  // A whole-result in-memory window: the host hands over every row, and the list renders only the
  // viewport's slice of it. A patch that changes a field and keeps every row's id at its rank needs
  // no identity bookkeeping; one that moves ids does, and that work reads the whole window.
  const W = 5000;
  const mkRows = (n: number): Row[] =>
    Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` }));

  function mount(onSelectionChange?: VirtualListOptions<Row>['onSelectionChange']) {
    let rowIdCalls = 0;
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns: [{ key: 'title', cell: (r) => r.title }],
      viewportHeight: 200,
      rowId: (r) => {
        rowIdCalls++;
        return r.id;
      },
      ...(onSelectionChange === undefined ? {} : { onSelectionChange }),
    });
    currentList = list;
    return {
      list,
      calls: () => rowIdCalls,
      resetCalls: () => {
        rowIdCalls = 0;
      },
    };
  }

  it('reads row ids only at the changed ranks for a value-only patch, and the whole window when ids move', () => {
    const { list, calls, resetCalls } = mount();
    list.apply({ kind: 'reset', result: { rows: mkRows(W), start: 0, count: W } });
    list.toggleSelection(2);
    list.toggleSelection(4); // a selection to carry, and the cursor on row 4
    resetCalls();

    list.apply({
      kind: 'patch',
      changes: [{ pos: 3, row: { id: 't3', title: 'Renamed' } }],
      count: W,
    });
    // The id check reads two ids per change; rendering the changed row reads one more for its
    // `aria-selected`. Nothing scales with the 5,000-row window.
    expect(calls()).toBeLessThanOrEqual(4); //
    expect(container.querySelector('[data-rowindex="3"]')?.textContent).toContain('Renamed');
    expect(list.selectedRank).toBe(4);
    expect(list.selectedRanks).toEqual([2, 4]);

    resetCalls();
    list.apply({
      kind: 'patch',
      changes: [
        { pos: 2, row: { id: 't4', title: 'Task 4' } },
        { pos: 4, row: { id: 't2', title: 'Task 2' } },
      ],
      count: W,
    });
    expect(calls()).toBeGreaterThan(W); // the swap still runs the identity work
    expect(list.selectedRank).toBe(2); // the cursor followed t4 to rank 2
  });

  it('still drops a selected row a field-edit patch shows has left the result', () => {
    const changes: number[][] = [];
    const { list } = mount((ranks) => changes.push(ranks));
    list.apply({ kind: 'reset', result: { rows: mkRows(10), start: 0, count: 10 } });
    list.toggleSelection(8);
    // The window shrinks to the first five rows of a result of ten: t8 is out of view, still selected.
    list.apply({ kind: 'window', start: 0, rows: mkRows(5) });
    expect(list.selectedRanks).toEqual([8]);
    // A field edit that also shrinks the result to five rows: the window now holds the whole
    // result, so t8 is gone.
    list.apply({
      kind: 'patch',
      changes: [{ pos: 1, row: { id: 't1', title: 'Edit' } }],
      count: 5,
    });
    expect(list.selectedRanks).toEqual([]);
    expect(changes.at(-1)).toEqual([]);
  });
});

/** The most entries any `Map` or `Set`, or any array that is filled, sorted or mapped, came to hold while
 * `run` ran. */
async function largestCollection(run: () => Promise<void> | void): Promise<number> {
  let largest = 0;
  const restore: Array<() => void> = [];
  const watch = (prototype: object, name: string): void => {
    const original = Object.getOwnPropertyDescriptor(prototype, name)!;
    const method = original.value as (...args: unknown[]) => unknown;
    Object.defineProperty(prototype, name, {
      ...original,
      value(this: { length?: number; size: number }, ...args: unknown[]) {
        const result = method.apply(this, args);
        largest = Math.max(largest, this.length ?? this.size);
        return result;
      },
    });
    restore.push(() => Object.defineProperty(prototype, name, original));
  };
  watch(Map.prototype, 'set');
  watch(Set.prototype, 'add');
  for (const name of ['push', 'map', 'sort']) watch(Array.prototype, name);
  try {
    await run();
  } finally {
    for (const undo of restore) undo();
  }
  return largest;
}

describe('VirtualList — a delta that moves rows costs a few passes over the window', () => {
  const N = 10_000;
  const rows: Row[] = Array.from({ length: N }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` }));
  const reranked = [rows[N - 1]!, ...rows.slice(0, N - 1)];

  it.each<[string, ProjectionDelta<Row>]>([
    ['patch', { changes: reranked.map((row, pos) => ({ pos, row })), count: N, kind: 'patch' }],
    ['reset', { result: { count: N, rows: reranked, start: 0 }, kind: 'reset' }],
  ])('a one-row re-rank by a %s builds no map of the window', async (type, delta) => {
    let rowIdCalls = 0;
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      columns: [{ key: 'title', cell: (r) => r.title }],
      container,
      rowHeight: ROW_H,
      rowId: (r) => {
        rowIdCalls++;
        return r.id;
      },
      viewportHeight: 200,
    });
    currentList = list;
    list.apply({ result: { count: N, rows, start: 0 }, kind: 'reset' });
    list.selectIndex(5);
    rowIdCalls = 0;
    const largest = await largestCollection(() => list.apply(delta));

    expect(list.selectedRank).toBe(6);
    expect(container.querySelector('[data-rowindex="0"]')?.textContent).toContain(`Task ${N - 1}`);
    // The viewport's rows, not the 10,000 of the window.
    expect(largest).toBeLessThan(100);
    // Whether it is a re-rank reads both windows, and the slide looks for the row from the other end.
    expect(rowIdCalls).toBeLessThan((type === 'patch' ? 3 : 0) * N + 500);
    const slides = [...container.querySelectorAll('[data-rowindex]')].filter(
      (host) => host.getAnimations().length > 0
    );
    expect(slides.length).toBe(
      type === 'patch' ? container.querySelectorAll('[data-rowindex]').length : 0
    );
  });
});

describe('VirtualList — a selected range costs the loaded rows in it, not its length', () => {
  const N = 1_000_000;
  const W = 50;
  const rowsFrom = (start: number, length = W): Row[] =>
    Array.from({ length }, (_, i) => ({ id: `t${start + i}`, title: `Task ${start + i}` }));
  const loaded = (start: number): ProjectionDelta<Row> => ({
    result: { count: N, rows: rowsFrom(start), start },
    kind: 'reset',
  });
  type Report = Pick<SelectionChangeDetail<Row>, 'ids' | 'pending' | 'ranks' | 'rows'>;
  const reports: Report[] = [];
  /** The longest array the host was handed. */
  const longest = (): number =>
    Math.max(...reports.flatMap((report) => Object.values(report).map((list) => list.length)));
  const pendingRows = ({ pending }: Report): number =>
    pending.reduce((sum, { end, start }) => sum + end - start, 0);
  afterEach(() => {
    reports.length = 0;
  });

  function mountList(options: Partial<VirtualListOptions<Row>>): VirtualList<Row> {
    container = document.createElement('div');
    document.body.append(container);
    currentList = createVirtualList<Row>({
      columns: [{ key: 'title', cell: (r) => r.title }],
      container,
      multiselectable: true,
      onSelectionChange: (ranks, rows, ids = [], _all, pending) =>
        reports.push({ ids, pending, ranks, rows }),
      rowHeight: ROW_H,
      viewportHeight: 200,
      ...options,
    });
    return currentList;
  }

  it.each([
    ['with rowId', { rowId: (r: Row) => r.id }],
    ['without rowId', {}],
  ])('Shift+End over a million rows %s, and the deltas after it', async (_, options) => {
    const list = mountList(options);
    list.apply(loaded(0));
    list.selectIndex(1);
    container.focus();
    const largest = await largestCollection(async () => {
      await userEvent.keyboard('{Shift>}{End}{/Shift}');
      list.apply(loaded(N - W)); // the rows the grid asks for now
      const row = { id: 'new', title: 'New' };
      list.apply({ changes: [{ pos: N - 2, row }], count: N, kind: 'patch' });
      list.toggleSelection(500_000); // takes a row in the middle out
    });
    // The two windows that were loaded, and what the list has for the rows it renders.
    expect(largest).toBeLessThan(4 * W);
    expect(longest()).toBeLessThanOrEqual(2 * W);
    // At the gesture every row but the first is selected, and no row past the first window is loaded.
    expect(reports[0]!.ranks).toEqual(Array.from({ length: W - 1 }, (_row, i) => i + 1));
    expect(reports[0]!.pending).toEqual([{ end: N, start: W }]);

    expect(list.selectedRank).toBe(500_000);
    const selected = list.selectedRanks;
    // With `rowId` the ranks of the first loaded rows are not known any more.
    expect(selected.at(-1)).toBe(N - 1);
    expect(selected.length).toBeGreaterThan(N - 2 * W);
    expect(selected.includes(500_000)).toBe(false);
    list.selectRange(499_999);
    expect(list.selectedRanks).toEqual([499_999, 500_000]);
  });

  it('rows deselected after a select-all with rowId, before they are loaded', async () => {
    const reported: Array<SelectionChangeDetail<Row>['all']> = [];
    const list = mountList({
      onSelectionChange: (_ranks, _rows, _ids, all) => reported.push(all),
      rowId: (r) => r.id,
    });
    list.apply(loaded(0));
    const largest = await largestCollection(() => {
      list.selectAll();
      const all = { except: [], pending: [{ end: N - W, start: W }] };
      list.setSelection(all); // as a page that kept an earlier report writes it
      list.toggleSelection(500_000);
      list.apply(loaded(500_000 - 10));
    });
    expect(largest).toBeLessThan(2 * W);
    expect(reported.map((all) => all?.pending)).toEqual([
      [],
      [
        { end: 500_000, start: W },
        { end: N - W, start: 500_001 },
      ],
      [
        { end: 499_990, start: W },
        { end: N - W, start: 500_040 },
      ],
    ]);
    expect(reported.at(-1)?.except).toHaveLength(W - 1);
  });

  it('a select-all without rowId, and a toggle after it', async () => {
    const list = mountList({});
    list.apply(loaded(0));
    const largest = await largestCollection(() => {
      list.selectAll();
      list.toggleSelection(500_000);
      list.apply(loaded(500_000 - 10));
      list.toggleSelection(500_001);
    });
    expect(largest).toBeLessThan(2 * W);
    expect(longest()).toBe(W);
    expect(reports.map(({ pending }) => pending)).toEqual([
      [{ end: N, start: W }],
      [
        { end: 500_000, start: W },
        { end: N, start: 500_001 },
      ],
      [
        { end: 499_990, start: 0 },
        { end: N, start: 500_040 },
      ],
    ]);
    expect(reports.map((report) => report.ranks.length + pendingRows(report))).toEqual([
      N,
      N - 1,
      N - 2,
    ]);
  });

  it.each(['sb-virtual-list', 'sb-table'] as const)(
    'Shift+End in <%s>, the rows it loads then, and a toggle in the middle',
    async (tag) => {
      defineVirtualList();
      defineTable();
      const element = document.createElement(tag) as VirtualListElement<Row>;
      container = element;
      element.style.height = '200px';
      let windows = 0;
      element.addEventListener('window-change', ({ detail: { end, start } }) => {
        windows++;
        element.start = start;
        element.rows = rowsFrom(start, Math.min(end, N) - start);
      });
      element.addEventListener('selection-change', ({ detail }) =>
        reports.push(detail as SelectionChangeDetail<Row>)
      );
      Object.assign(element, {
        caption: 'Tasks',
        columns: [{ cell: (r: Row) => r.title, header: 'Title', key: 'title' }],
        count: N,
        label: 'Tasks',
        multiselectable: true,
        rowHeight: ROW_H,
        rowId: (r: Row) => r.id,
        rows: rowsFrom(0),
      });
      document.body.append(element);
      await element.updateComplete;
      const grid = element.querySelector<HTMLElement>('[role="grid"]')!;
      grid.focus();
      // The row in the middle of the grid, once the rows near the middle of the result are there. A row
      // at the edge or out of view would make the click scroll, load a window and correct the position (#1018).
      const middle = (): HTMLElement | undefined => {
        const { height, left, top, width } = grid.getBoundingClientRect();
        const row = document
          .elementFromPoint(left + width / 2, top + height / 2)
          ?.closest<HTMLElement>('[data-rowindex][aria-selected="true"]');
        return row && Math.abs(Number(row.dataset['rowindex']) - N / 2) < 1000 ? row : undefined;
      };
      const largest = await largestCollection(async () => {
        await userEvent.keyboard('{Shift>}{End}{/Shift}');
        await expect.poll(() => grid.textContent).toContain(`Task ${N - 1}`);
        grid.scrollTop = grid.scrollHeight / 2;
        await expect.poll(middle).toBeDefined();
        await userEvent.click(middle()!, { modifiers: ['ControlOrMeta'] });
      });
      // Each window that was loaded, of which there are a few.
      expect(windows).toBeLessThan(8);
      expect(largest).toBeLessThan(6 * W);
      expect(longest()).toBeLessThan(6 * W);
      const count = (report: Report): number => report.ids.length + pendingRows(report);
      expect(reports.length).toBeGreaterThan(2); // the gesture, the deltas after it and the toggle
      expect(reports.map(count)).toEqual([...reports.slice(1).map(() => N), N - 1]);
      expect(reports.at(-1)!.rows).not.toContain(null);
    }
  );
});
