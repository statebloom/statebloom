// A grid that is low for what it holds: a header that would take more than half of it scrolls away with the
// rows, so that every row can come into view. Real layout, a real wheel and real keys.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { enableGrowingRows } from './growing-rows.js';
import { defineTable, type TableElement } from './table-element.js';
import { scaledTimeout } from './timeout-scale.test.support.js';
import { createVirtualList, type VirtualList, type VirtualListOptions } from './virtual-list.js';

interface Task {
  readonly id: string;
  readonly title: string;
}

const LINE = 20;
/** A title of `lines` lines: the column is one word wide. */
const task = (id: number, lines = 1 + (id % 4)): Task => ({
  id: `t${id}`,
  title: Array.from({ length: lines }, () => 'lorem').join(' '),
});
const tasks = (count: number): Task[] => Array.from({ length: count }, (_, i) => task(i));
const columns = [{ cell: (row: Task) => row.title, header: 'Task', key: 'title' }];
const rowId = (row: Task): string => row.id;

let container: HTMLElement;
let list: VirtualList<Task> | undefined;
const style = document.createElement('style');

function mount(
  options: Partial<VirtualListOptions<Task>> = {},
  rows: readonly Task[] = tasks(40),
  height = 200
): VirtualList<Task> {
  container = document.createElement('div');
  container.style.cssText = `font: 16px/${LINE}px monospace; height: ${height}px; width: 90px`;
  document.body.append(container);
  list = createVirtualList<Task>({
    columns,
    container,
    label: 'Tasks',
    overscan: 1,
    rowHeight: 'auto',
    rowId,
    ...options,
  });
  list.apply({ result: { count: rows.length, rows: [...rows], start: 0 }, kind: 'reset' });
  return list;
}
async function mountTable(header: string, height: number): Promise<TableElement<Task>> {
  const table = document.createElement('sb-table') as TableElement<Task>;
  table.style.cssText = `font: 16px/${LINE}px monospace; height: ${height}px; width: 90px`;
  Object.assign(table, {
    caption: 'Tasks',
    columns: [{ ...columns[0]!, header, sortable: true, value: rowId }],
    rowHeight: 'auto',
    rowId,
    rows: tasks(40),
  });
  document.body.append(table);
  await table.updateComplete;
  container = table.querySelector<HTMLElement>('[role="grid"]')!;
  return table;
}
const headerHeight = (height: number): void => {
  style.textContent = `[role="columnheader"] { height: ${height}px }`;
};

const frames = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
};
/**
 * One turn of the wheel over the grid, returning once the grid has scrolled and come to rest. `signal` is
 * the test's own: a test that has timed out runs on, and would turn the wheel over the grid of the next one.
 */
async function turnWheel(y: number, signal: AbortSignal): Promise<void> {
  const from = container.scrollTop;
  const end = y > 0 ? container.scrollHeight - container.clientHeight : 0;
  signal.throwIfAborted();
  await userEvent.wheel(container, { delta: { y } });
  if (Math.abs(end - from) >= 1) await expect.poll(() => container.scrollTop).not.toBe(from);
  await expect
    .poll(async () => {
      const before = container.scrollTop;
      await frames();
      return container.scrollTop - before;
    })
    .toBe(0);
}
const headerBox = (): DOMRect =>
  container.querySelector('[role="columnheader"]')!.parentElement!.getBoundingClientRect();
/** The rows by rank, from the upper edge of the grid, with the part of the grid that shows rows. */
function layout(): {
  readonly header: { readonly bottom: number; readonly top: number };
  readonly rows: ReadonlyArray<{
    readonly bottom: number;
    readonly rank: number;
    readonly top: number;
  }>;
  readonly start: number;
} {
  const { top: edge } = container.getBoundingClientRect();
  const { bottom, top } = headerBox();
  const rows = [...container.querySelectorAll<HTMLElement>('[data-rowindex]')]
    .map((row) => {
      const box = row.getBoundingClientRect();
      const rank = Number(row.dataset['rowindex']);
      return { bottom: box.bottom - edge, rank, top: box.top - edge };
    })
    .toSorted((a, b) => a.rank - b.rank);
  return {
    header: { bottom: bottom - edge, top: top - edge },
    rows,
    start: Math.max(0, bottom - edge),
  };
}
/** The ranks of the rows that are wholly in view. */
function whole(): number[] {
  const { rows, start } = layout();
  return rows
    .filter(({ bottom, top }) => top >= start - 1 && bottom <= container.clientHeight + 1)
    .map(({ rank }) => rank);
}

beforeAll(() => {
  enableGrowingRows();
  defineTable();
});
beforeEach(() => {
  document.head.append(style);
});
afterEach(() => {
  list?.dispose();
  list = undefined;
  document.body.replaceChildren();
  document.documentElement.style.removeProperty('font-size');
  style.textContent = '';
  style.remove();
});

describe('a header of 300 px in a grid of 200 px', () => {
  /** For many round trips to the browser, each of which has a limit of its own. */
  const ROUND_TRIPS_MS = scaledTimeout(30_000);
  beforeEach(() => headerHeight(300));

  it(
    'lets the wheel bring every row wholly into view, down and up',
    async ({ signal }) => {
      mount({}, tasks(12));
      await frames();
      expect(layout().header).toEqual({ bottom: 300, top: 0 });
      // By no more than a row fits in beside a cut one, and no further than the rows and the header go.
      for (const y of [100, -100]) {
        const seen = new Set(whole());
        for (let i = 0; i < 9; i++) {
          await turnWheel(y, signal);
          for (const rank of whole()) seen.add(rank);
        }
        expect(seen.size).toBe(12);
      }
      const { header, rows } = layout();
      expect(header.top).toBeCloseTo(0, 0);
      expect(rows[0]!.top).toBeCloseTo(300, 0);
    },
    ROUND_TRIPS_MS
  );

  it(
    'lets the keys bring every row wholly into view, down and up',
    async () => {
      const made = mount();
      await frames();
      container.focus();
      /** The key has moved the cursor to `rank`, and that row has been brought wholly into view. */
      const press = async (key: string, rank: number): Promise<void> => {
        await userEvent.keyboard(key);
        await expect.poll(() => made.selectedRank).toBe(rank);
        await expect.poll(whole).toContain(rank);
      };
      for (let rank = 1; rank < 40; rank++) await press('{ArrowDown}', rank);
      for (let rank = 38; rank >= 0; rank--) await press('{ArrowUp}', rank);
      await press('{End}', 39);
      await press('{Home}', 0);
    },
    ROUND_TRIPS_MS
  );

  it('comes into view with the key that goes to it, and the rows with the key back', async () => {
    const table = await mountTable('Task', 200);
    await frames();
    container.focus();
    await userEvent.keyboard('{End}{Home}');
    expect(layout().header.bottom).toBeLessThanOrEqual(0);
    await userEvent.keyboard('{ArrowUp}');
    expect(container.getAttribute('aria-activedescendant')).toBe(
      table.querySelector('[role="columnheader"]')!.id
    );
    expect(layout().header.top).toBeCloseTo(0, 0);
    await userEvent.keyboard('{ArrowDown}');
    expect(whole()).toContain(0);
    container.blur();
  });
});

describe('Page Down and Page Up in a row that is higher than the grid', () => {
  const HIGH = 30; // lines, in a grid of ten with the header
  const rows = Array.from({ length: 9 }, (_, i) => task(i, i === 4 ? HIGH : 1));
  const cursor = (): number => list!.selectedRank;
  const active = (): Element | null =>
    document.getElementById(container.getAttribute('aria-activedescendant') ?? '');
  const rowOf = (rank: number): Element => container.querySelector(`[data-rowindex="${rank}"]`)!;

  /** The lines of the row at `rank` that are wholly in view, numbered from its upper edge. */
  function lines(rank: number, height: number): number[] {
    const { rows: shown, start } = layout();
    const { top } = shown.find((row) => row.rank === rank)!;
    return Array.from({ length: height / LINE }, (_, i) => i).filter(
      (i) => top + i * LINE >= start - 1 && top + (i + 1) * LINE <= container.clientHeight + 1
    );
  }
  /** Press `key` until the cursor leaves the row, and return the lines seen on the way. */
  async function read(key: string, height: number): Promise<number[]> {
    const rank = cursor();
    const seen = new Set<number>();
    for (let i = 0; i < 10 && cursor() === rank; i++) {
      for (const line of lines(rank, height)) seen.add(line);
      await userEvent.keyboard(key);
      await frames();
    }
    return [...seen].toSorted((a, b) => a - b);
  }
  const every = Array.from({ length: HIGH }, (_, i) => i);

  it('read all of it before the cursor moves on, down and up', async () => {
    mount({}, rows);
    container.focus();
    list!.selectIndex(4);
    const row = rowOf(4);
    await userEvent.keyboard('{PageDown}');
    expect(cursor()).toBe(4);
    expect(active()).toBe(row);
    expect(row.getBoundingClientRect().top).toBeLessThan(container.getBoundingClientRect().top);
    list!.selectIndex(4);
    expect(await read('{PageDown}', HIGH * LINE)).toEqual(every);
    expect(cursor()).toBeGreaterThan(4);
    expect(whole()).toContain(cursor());
    expect(active()).toBe(rowOf(cursor()));

    list!.selectIndex(5);
    await userEvent.keyboard('{PageUp}');
    expect(cursor()).toBe(4);
    expect(lines(4, HIGH * LINE)).toContain(HIGH - 1);
    expect(await read('{PageUp}', HIGH * LINE)).toEqual(every);
    expect(cursor()).toBeLessThan(4);
    expect(whole()).toContain(cursor());
  });

  it('keep the active cell, and leave the arrow keys and Shift as they are', async () => {
    mount({ multiselectable: true }, rows);
    container.focus();
    list!.selectIndex(4);
    await userEvent.keyboard('{ArrowRight}{PageDown}');
    expect(active()).toBe(rowOf(4).children[0]);
    await userEvent.keyboard('{ArrowDown}');
    expect(cursor()).toBe(5);
    await userEvent.keyboard('{ArrowUp}{Shift>}{PageDown}{/Shift}');
    expect(cursor()).toBeGreaterThan(4);
    expect(list!.selectedRanks[0]).toBe(4);
  });

  it('stop at the end of the last row and at the start of the first', async () => {
    mount({}, [task(0, HIGH), task(1), task(2, HIGH)]);
    container.focus();
    await userEvent.keyboard('{End}');
    for (let i = 0; i < 6; i++) await userEvent.keyboard('{PageDown}');
    await frames();
    expect(lines(2, HIGH * LINE)).toContain(HIGH - 1);
    await userEvent.keyboard('{Home}{PageDown}');
    for (let i = 0; i < 6; i++) await userEvent.keyboard('{PageUp}');
    await frames();
    expect(cursor()).toBe(0);
    expect(lines(0, HIGH * LINE)).toContain(0);
  });

  it('read rows of one height, and the header that scrolls away above the first', async () => {
    mount({ rowHeight: 400 }, tasks(4));
    container.focus();
    expect(layout().header.top).toBe(0);
    for (const rank of [0, 1, 2]) {
      expect(cursor()).toBe(rank);
      expect(await read('{PageDown}', 400)).toEqual(every.slice(0, 20));
    }
    for (const rank of [3, 2, 1]) {
      expect(cursor()).toBe(rank);
      await read('{PageUp}', 400);
    }
    for (let i = 0; i < 8; i++) await userEvent.keyboard('{PageUp}');
    await frames();
    expect(cursor()).toBe(0);
    expect(layout().header.top).toBe(0);
  });

  it('go to the row first when it is out of view and its height was forgotten', async () => {
    mount(
      {},
      tasks(200).map((row, i) => (i === 50 ? task(i, HIGH) : row))
    );
    container.focus();
    list!.selectIndex(50);
    container.scrollTop = 0;
    await frames();
    container.style.width = '100px';
    await frames();
    await userEvent.keyboard('{PageDown}');
    expect(cursor()).toBe(50);
    expect(lines(50, HIGH * LINE)).toContain(0);
  });
});

describe('the limit', () => {
  it.each([
    [100, true],
    [101, false],
  ])('a header of %i px in a grid of 200 px sticks: %s', async (height, sticks) => {
    headerHeight(height);
    mount();
    await frames();
    container.scrollTop = 150;
    await frames();
    expect(layout().header.top).toBeCloseTo(sticks ? 0 : -150, 0);
    expect(whole()[0]).toBeGreaterThan(0);
  });

  it.each(['auto', 60])(
    'moves no row when the grid crosses it, with the row height %s',
    async (rowHeight) => {
      headerHeight(60);
      mount({ rowHeight });
      list!.selectIndex(20);
      await frames();
      const drawn = new Map(layout().rows.map(({ rank, top }) => [rank, top]));
      for (const [height, top] of [
        [100, 'gone'],
        [200, 'stuck'],
      ] as const) {
        container.style.height = `${height}px`;
        await frames();
        const { header, rows } = layout();
        if (top === 'stuck') expect(header.top).toBeCloseTo(0, 0);
        else expect(header.bottom).toBeLessThanOrEqual(0);
        const shown = rows.filter((row) => row.bottom > 0 && row.top < height);
        expect(shown.length).toBeGreaterThan(0);
        for (const row of shown) {
          if (drawn.has(row.rank)) expect(row.top).toBeCloseTo(drawn.get(row.rank)!, 0);
        }
      }
    }
  );
});

describe('a list at its start stays there, with the header in view', () => {
  it.each(['calc(1lh + 0.75rem)', 'auto'])(
    'when larger text makes the header too high, with the row height %s',
    async (rowHeight) => {
      mount({ rowHeight }, tasks(40), 70);
      container.style.font = '1rem/1.25 monospace';
      await frames();
      const { bottom } = headerBox();
      document.documentElement.style.fontSize = '250%';
      await frames();
      expect(headerBox().bottom).toBeGreaterThan(bottom);
      expect(container.scrollTop).toBe(0);
      expect(layout().header.top).toBeCloseTo(0, 0);
      expect(layout().rows[0]!.top).toBeCloseTo(layout().header.bottom, 0);
    }
  );

  it('when a table gets a header that is too high', async () => {
    const table = await mountTable('Task', 90);
    await frames();
    expect(layout().header).toEqual({ bottom: 24, top: 0 });
    table.columns = [{ ...columns[0]!, header: 'lorem lorem lorem lorem' }];
    await table.updateComplete;
    await frames();
    expect(layout().header).toEqual({ bottom: 80, top: 0 });
  });
});

it('asks for the rows in view when the header has scrolled away', async () => {
  const onWindowChange = vi.fn();
  mount({ onWindowChange, overscan: 0, rowHeight: 60 }, tasks(40), 100);
  container.scrollTop = 60 + 10 * 60;
  await frames();
  expect(onWindowChange).toHaveBeenLastCalledWith(10, 13);
  expect(whole()).toEqual([10]);
});

it('draws the header above the first of more rows than a browser can lay out', async () => {
  const COUNT = 5_000_000;
  const made = mount({ rowHeight: 40, rowId: () => '' }, [], 70);
  const show = (start: number): void =>
    made.apply({
      result: { count: COUNT, rows: Array.from({ length: 8 }, (_, i) => task(start + i)), start },
      kind: 'reset',
    });
  show(COUNT / 2 - 2);
  made.selectIndex(COUNT / 2);
  await frames();
  expect(whole()).toEqual([COUNT / 2]);
  expect(layout().header.bottom).toBeLessThanOrEqual(0);
  show(0);
  container.scrollTop = 0;
  await frames();
  const { header, rows } = layout();
  expect(header).toEqual({ bottom: 40, top: 0 });
  expect(rows[0]!.top).toBeCloseTo(40, 0);
});
