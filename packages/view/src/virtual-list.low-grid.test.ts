// A grid that is low for what it holds: a header that would take more than half of it scrolls away with the
// rows, so that every row can come into view. Real layout, a real wheel and real keys.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { enableGrowingRows } from './growing-rows.js';
import { defineTable, type TableElement } from './table-element.js';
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
  list.apply({ result: { count: rows.length, rows: [...rows], start: 0 }, type: 'reset' });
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
  list?.destroy();
  list = undefined;
  document.body.replaceChildren();
  document.documentElement.style.removeProperty('font-size');
  style.textContent = '';
  style.remove();
});

describe('a header of 300 px in a grid of 200 px', () => {
  beforeEach(() => headerHeight(300));

  it('lets the wheel bring every row wholly into view, down and up', async () => {
    mount({}, tasks(12));
    await frames();
    expect(layout().header).toEqual({ bottom: 300, top: 0 });
    // By no more than a row fits in beside a cut one, and no further than the rows and the header go.
    for (const y of [100, -100]) {
      const seen = new Set(whole());
      for (let i = 0; i < 9; i++) {
        await userEvent.wheel(container, { delta: { y } });
        await frames();
        for (const rank of whole()) seen.add(rank);
      }
      expect(seen.size).toBe(12);
    }
    const { header, rows } = layout();
    expect(header.top).toBeCloseTo(0, 0);
    expect(rows[0]!.top).toBeCloseTo(300, 0);
  });

  it('lets the keys bring every row wholly into view, down and up', async () => {
    const made = mount();
    container.focus();
    for (const key of ['{ArrowDown}', '{ArrowUp}']) {
      for (let i = 0; i < 39; i++) {
        await userEvent.keyboard(key);
        expect(whole()).toContain(made.selectedRank);
      }
    }
    expect(made.selectedRank).toBe(0);
    for (const [key, rank] of [
      ['{End}', 39],
      ['{Home}', 0],
    ] as const) {
      await userEvent.keyboard(key);
      expect(made.selectedRank).toBe(rank);
      expect(whole()).toContain(rank);
    }
  });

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
      type: 'reset',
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
