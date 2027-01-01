// Rows that are as high as their text (`rowHeight: 'auto'`, growing-rows.ts), in a page. The wheel, a list of
// 100,000 rows and enlarged text are in growing-rows.browser.test.ts.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { capture } from './diagnostics.js';
import { enableGrowingRows } from './growing-rows.js';
import { defineTable, type TableElement } from './table-element.js';
import { createVirtualList, type VirtualList, type VirtualListOptions } from './virtual-list.js';
import { MAX_GROWING_ROWS } from './virtual-list-row-height.js';

interface Task {
  readonly id: string;
  readonly status: string;
  readonly title: string;
}

const LINE = 20;
const WORD = 'lorem';
/** A title of `lines` words, each on a line of its own: the column is one word wide. */
const task = (id: number, lines = 1 + (id % 4)): Task => ({
  id: `t${id}`,
  status: 'open',
  title: Array.from({ length: lines }, () => WORD).join(' '),
});
const tasks = (count: number): Task[] => Array.from({ length: count }, (_, i) => task(i));

const status = {
  cell: (row: Task) => row.status,
  edit: {
    options: [
      { label: 'Open', value: 'open' },
      { label: 'Done', value: 'done' },
    ],
    value: (row: Task) => row.status,
  },
  header: 'Status',
  key: 'status',
};
const columns = [{ cell: (row: Task) => row.title, header: 'Task', key: 'title' }, status];

const frames = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
};
const gridOf = (root: Element): HTMLElement =>
  root.matches('[role="grid"]')
    ? (root as HTMLElement)
    : root.querySelector<HTMLElement>('[role="grid"]')!;
const headerOf = (root: Element): HTMLElement =>
  root.querySelector('[role="columnheader"]')!.parentElement!;
const rowOf = (root: Element, rank: number): HTMLElement | null =>
  root.querySelector<HTMLElement>(`[data-rowindex="${rank}"]`);

interface Shown {
  readonly bottom: number;
  readonly rank: number;
  readonly text: string;
  readonly top: number;
}
/** The rows in view, by rank, from the lower edge of the header. */
function inView(root: Element): Shown[] {
  const start = headerOf(root).getBoundingClientRect().bottom;
  const grid = gridOf(root);
  const end = grid.getBoundingClientRect().top + grid.clientTop + grid.clientHeight;
  return [...root.querySelectorAll<HTMLElement>('[data-rowindex]')]
    .map((row) => {
      const { bottom, top } = row.getBoundingClientRect();
      const rank = Number(row.dataset['rowindex']);
      return { bottom: bottom - start, rank, text: row.textContent, top: top - start };
    })
    .filter(({ bottom, top }) => bottom > 0.5 && top < end - start - 0.5)
    .toSorted((a, b) => a.rank - b.rank);
}
const height = (root: Element): number =>
  gridOf(root).clientHeight - headerOf(root).getBoundingClientRect().height;

/** The rows in view lie one below the other and leave no part of the grid empty. */
function expectFilled(root: Element): void {
  const rows = inView(root);
  expect(rows[0]!.top).toBeLessThanOrEqual(1);
  expect(rows.at(-1)!.bottom).toBeGreaterThanOrEqual(height(root) - 1);
  rows.slice(1).forEach(({ rank, top }, i) => {
    expect(rank).toBe(rows[i]!.rank + 1);
    expect(Math.abs(top - rows[i]!.bottom)).toBeLessThanOrEqual(1);
  });
}
/** The row at `rank` is wholly in view. */
function expectShown(root: Element, rank: number): void {
  const row = inView(root).find((shown) => shown.rank === rank);
  expect(row, `row ${rank} is in view`).toBeDefined();
  expect(row!.top).toBeGreaterThanOrEqual(-1);
  expect(row!.bottom).toBeLessThanOrEqual(height(root) + 1);
}

function mount(
  options: Partial<VirtualListOptions<Task>> = {},
  rows: readonly Task[] = tasks(400)
): { container: HTMLElement; list: VirtualList<Task> } {
  const container = document.createElement('div');
  container.style.cssText = `font: 16px/${LINE}px monospace; height: 300px; width: 180px`;
  document.body.append(container);
  const list = createVirtualList<Task>({
    columns,
    container,
    label: 'Tasks',
    overscan: 2,
    rowHeight: 'auto',
    rowId: (row) => row.id,
    ...options,
  });
  list.apply({ result: { count: rows.length, rows: [...rows], start: 0 }, kind: 'reset' });
  lists.push(list);
  return { container, list };
}
const lists: VirtualList<Task>[] = [];

let events: ReturnType<typeof capture>;
const reports = (): string[] =>
  events.events.filter(({ code }) => code === 'SB411').map(({ message }) => message);

beforeAll(() => {
  enableGrowingRows();
  defineTable();
});
beforeEach(() => {
  events = capture();
});
afterEach(() => {
  events.stop();
  for (const list of lists.splice(0)) list.dispose();
  document.body.replaceChildren();
});

describe('rows that grow', () => {
  it('are as high as their text, in place in the task that shows them', () => {
    const { container } = mount();
    // A row of one line has the least height, 24 px.
    expect(
      inView(container)
        .slice(0, 4)
        .map(({ bottom, top }) => bottom - top)
    ).toEqual([24, 40, 60, 80]);
    expectFilled(container);
    expect(reports()).toEqual([]);
  });

  it('come with the attribute of an element in plain HTML', async () => {
    document.body.innerHTML =
      '<sb-table caption="Tasks" row-height="auto" style="height: 300px; width: 180px; font: 16px/20px monospace"></sb-table>';
    const table = document.querySelector('sb-table') as TableElement<Task>;
    Object.assign(table, { columns, rowId: (row: Task) => row.id, rows: tasks(400) });
    await table.updateComplete;
    expect(rowOf(table, 3)!.offsetHeight).toBe(80);
    expectFilled(table);
    // Right after the options were written, without waiting for the element.
    table.rows = tasks(300);
    table.selectIndex(299);
    expectShown(table, 299);
  });

  it('grow with the header, whose text wraps too', () => {
    const { container } = mount({
      columns: [{ ...columns[0]!, header: `${WORD} ${WORD} ${WORD}` }, status],
    });
    expect(headerOf(container).offsetHeight).toBe(60);
    expect(inView(container)[0]!.top).toBe(0);
  });

  it.each([0, 137, 399])('show row %i when it is selected', async (rank) => {
    const { container, list } = mount();
    list.selectIndex(rank);
    expectShown(container, rank);
    expectFilled(container);
    await frames();
    expectShown(container, rank);
  });

  it('keep the selected row in view when its content arrives late', async () => {
    const late = new Map<string, HTMLElement>();
    const { container, list } = mount({
      columns: [
        {
          cell: (row) => {
            const box = late.get(row.id) ?? document.createElement('div');
            late.set(row.id, box);
            return box;
          },
          key: 'late',
        },
      ],
    });
    list.selectIndex(399);
    for (const box of late.values()) box.style.height = '70px';
    await frames();
    expect(rowOf(container, 399)!.offsetHeight).toBe(70);
    expectShown(container, 399);
    expectFilled(container);
  });
});

describe('Page Down and Page Up in rows that grow', () => {
  const cursor = (root: Element): number =>
    Number(root.querySelector<HTMLElement>('[data-cursor]')!.dataset['rowindex']);

  it('move by the rows that fit, into rows never measured', async () => {
    const { container } = mount();
    container.focus();
    const heights = tasks(400).map(({ id }) =>
      Math.max(24, (1 + (Number(id.slice(1)) % 4)) * LINE)
    );
    /** How many rows from `from` on, or up from it, are together no higher than the view. */
    const fit = (from: number, step: 1 | -1): number => {
      let count = 0;
      for (let left = height(container); (left -= heights[from + step * count]!) >= 0;) count++;
      return count;
    };
    let at = 0;
    for (let i = 0; i < 8; i++) {
      const next = at + fit(at, 1);
      await userEvent.keyboard('{PageDown}');
      expect(cursor(container)).toBe(next);
      expectShown(container, next);
      at = next;
    }
    await userEvent.keyboard('{End}');
    expect(cursor(container)).toBe(399);
    expectShown(container, 399);
    at = 399;
    for (let i = 0; i < 8; i++) {
      const next = at - fit(at, -1);
      await userEvent.keyboard('{PageUp}');
      expect(cursor(container)).toBe(next);
      expectShown(container, next);
      at = next;
    }
  });

  it('move past a row higher than the grid from its end and its start', async () => {
    const rows = tasks(60).map((row, i) => (i === 20 ? task(i, 40) : row));
    const { container, list } = mount({}, rows);
    container.focus();
    list.selectIndex(20);
    expect(inView(container)).toMatchObject([{ rank: 20, top: 0 }]);
    await userEvent.keyboard('{PageUp}');
    expect(cursor(container)).toBe(19);
    expectShown(container, 19);
    list.selectIndex(21);
    await userEvent.keyboard('{PageUp}');
    expect(cursor(container)).toBe(20);
    expect(inView(container).at(-1)).toMatchObject({ bottom: height(container), rank: 20 });
    await userEvent.keyboard('{PageDown}');
    expect(cursor(container)).toBe(21);
    expectShown(container, 21);
  });
});

describe('the place in rows that grow', () => {
  /** Scroll to the middle and return the first row that is wholly in view. */
  async function scrolled(container: HTMLElement, list: VirtualList<Task>): Promise<Shown> {
    list.selectIndex(200);
    await frames();
    return inView(container).find(({ top }) => top >= 0)!;
  }

  it('stays when rows come and go above it', async () => {
    const { container, list } = mount();
    const before = await scrolled(container, list);
    const added = Array.from({ length: 7 }, (_, i) => task(1000 + i, 5));
    for (const [rows, by] of [
      [[...added, ...tasks(400)], 7],
      [tasks(400), 0],
      [tasks(400).slice(9), -9],
    ] as const) {
      list.apply({ result: { count: rows.length, rows: [...rows], start: 0 }, kind: 'reset' });
      const now = inView(container).find(({ rank }) => rank === before.rank + by)!;
      expect(now.text).toBe(before.text);
      expect(now.top).toBeCloseTo(before.top, 0);
      expectFilled(container);
    }
  });

  it('stays at the top of the list when rows are added there', () => {
    const { container, list } = mount();
    list.apply({
      result: { count: 401, rows: [task(1000, 5), ...tasks(400)], start: 0 },
      kind: 'reset',
    });
    expect(inView(container)[0]).toMatchObject({ bottom: 100, rank: 0, top: 0 });
  });

  /** Show the first `count` of the 400 rows, as a filter does. */
  async function filter(list: VirtualList<Task>, count: number): Promise<void> {
    list.apply({ result: { count, rows: tasks(count), start: 0 }, kind: 'reset' });
    await frames();
  }
  const ranksInView = (root: Element): number[] => inView(root).map(({ rank }) => rank);

  it('stays when filtered rows come back, not at a cursor row that was filtered out', async () => {
    const { container, list } = mount();
    list.selectIndex(300);
    await frames();
    await filter(list, 50);
    const before = ranksInView(container);
    expect(before).toContain(49);
    await filter(list, 400);
    expect(ranksInView(container)).toEqual(before);
    expectFilled(container);
  });

  it('stays at the first row when all but three rows were filtered out after End', async () => {
    const { container, list } = mount();
    container.focus();
    await userEvent.keyboard('{End}');
    await frames();
    await filter(list, 3);
    expect(ranksInView(container)).toEqual([0, 1, 2]);
    await filter(list, 400);
    expectShown(container, 0);
    expectFilled(container);
  });

  it('does not follow the cursor row to its new rank in a sort', async () => {
    const { container, list } = mount();
    list.selectIndex(20);
    await frames();
    const before = inView(container)[0]!.rank;
    list.apply({ result: { count: 400, rows: tasks(400).toReversed(), start: 0 }, kind: 'reset' });
    await frames();
    expect(list.selectedRank).toBe(379);
    expect(Math.abs(inView(container)[0]!.rank - before)).toBeLessThanOrEqual(1);
  });

  it('is the same rank after a sort, with the height of each row by its id', async () => {
    const { container, list } = mount();
    const before = await scrolled(container, list);
    const rows = tasks(400).toReversed();
    list.apply({ result: { count: 400, rows, start: 0 }, kind: 'reset' });
    await frames();
    // Near the middle of the list most rows stay in view, and slide.
    for (const slide of container.getAnimations({ subtree: true })) slide.finish();
    expect(inView(container).map(({ rank }) => rank)).toContain(before.rank);
    for (const { bottom, rank, top } of inView(container)) {
      expect(bottom - top).toBe(Math.max(24, (1 + ((399 - rank) % 4)) * LINE));
    }
    expectFilled(container);
  });

  it('stays when the width changes, with focus and an open editor', async () => {
    const { container, list } = mount();
    const before = await scrolled(container, list);
    container.focus();
    list.beginEdit('status');
    const editor = container.querySelector('select')!;
    expect(document.activeElement).toBe(editor);
    for (const width of ['320px', '180px']) {
      container.style.width = width;
      await frames();
      expect(document.activeElement).toBe(editor);
      expect(editor.isConnected).toBe(true);
      expectFilled(container);
      const now = inView(container).find(({ rank }) => rank === before.rank)!;
      expect(now.top).toBeCloseTo(before.top, 0);
    }
  });

  it('keeps an open editor that higher rows push out of view', async () => {
    const { container, list } = mount({ overscan: 0 });
    await scrolled(container, list);
    container.focus();
    list.beginEdit('status');
    const editor = container.querySelector('select')!;
    container.scrollTop -= 3; // the user has scrolled, so the cursor row need not be in view
    await frames();
    container.style.lineHeight = '90px';
    await frames();
    expect(inView(container).map(({ rank }) => rank)).not.toContain(200);
    expect(document.activeElement).toBe(editor);
    expectFilled(container);
  });

  it('forgets the heights of all rows when the width changes', async () => {
    const { container, list } = mount();
    for (let rank = 0; rank < 400; rank += 5) list.selectIndex(rank);
    container.style.width = '900px'; // every title on one line
    await new Promise((done) => setTimeout(done, 200)); // the range is fitted when the list is quiet
    const least = 24;
    expect(container.scrollHeight).toBe(headerOf(container).offsetHeight + 400 * least);
  });

  it('stays when the grid goes from one height to its own heights and back', async () => {
    const { container, list } = mount({ rowHeight: 50 });
    list.selectIndex(200);
    await frames();
    const { rank } = inView(container)[0]!;
    list.setRowHeight('auto');
    expect(inView(container)[0]!.rank).toBe(rank);
    expect(rowOf(container, 199)!.offsetHeight).toBe(80);
    expectFilled(container);
    list.setRowHeight(50);
    await frames();
    expect(inView(container)[0]!.rank).toBe(rank);
    expect(rowOf(container, 199)!.offsetHeight).toBe(50);
    expect(getComputedStyle(rowOf(container, 199)!.children[0]!).whiteSpace).toBe('nowrap');
    expect(headerOf(container).offsetHeight).toBe(50);
    expectFilled(container);
  });

  it('is carried to a list that replaces this one', async () => {
    const { container, list } = mount();
    const before = await scrolled(container, list);
    const restore = list.snapshot();
    list.dispose();
    lists.length = 0;
    const next = createVirtualList<Task>({
      columns: columns.slice(0, 1),
      container,
      restore,
      rowHeight: 'auto',
      rowId: (row) => row.id,
    });
    lists.push(next);
    next.apply({ result: { count: 400, rows: tasks(400), start: 0 }, kind: 'reset' });
    expect(Math.abs(inView(container)[0]!.rank - before.rank)).toBeLessThanOrEqual(1);
    expectFilled(container);
  });

  it('reaches the first and the last row by script', async () => {
    const { container, list } = mount();
    await scrolled(container, list);
    container.scrollTop = 0;
    await frames();
    expectShown(container, 0);
    container.scrollTop = container.scrollHeight;
    await frames();
    expectShown(container, 399);
  });
});

describe('the start of the range while rows were taken to be lower than they are', () => {
  /** Ten rows of one line, then rows of five: the list first takes these to be low too. */
  const rows = Array.from({ length: 400 }, (_, i) => task(i, i < 10 ? 1 : 5));

  it('is the first row for a script or the scrollbar', async () => {
    const { container, list } = mount({}, rows);
    list.selectIndex(20);
    expect(container.scrollTop).toBeGreaterThan(0);
    container.scrollTop = 0;
    await frames();
    expectShown(container, 0);
  });

  it('leaves the wheel more to scroll, without a pause', async () => {
    const { container, list } = mount({}, rows);
    list.selectIndex(30);
    // With no distance, since WebKit scrolls for an event of a script too.
    const wheel = (): boolean => container.dispatchEvent(new WheelEvent('wheel'));
    wheel();
    container.scrollTop = 0; // what the browser does for a long turn
    await frames();
    const [first] = inView(container);
    expect(first!.rank).toBeGreaterThan(0);
    let corrected = 0;
    // The wheel goes on turning. Real time: the list waits for its own scroll to be quiet.
    for (let i = 0; i < 10; i++) {
      wheel();
      await new Promise((done) => setTimeout(done, 50));
      corrected = Math.max(corrected, container.scrollTop);
    }
    expect(corrected).toBeGreaterThan(0);
    expect(inView(container)[0]).toEqual(first);
  });
});

describe('rows that grow and the rest of the grid', () => {
  it('make room for an editor that is higher than its text, and take it back', async () => {
    const style = document.createElement('style');
    style.textContent = '.cell-editor { height: 90px }';
    document.head.append(style);
    try {
      const { container, list } = mount();
      list.beginEdit('status');
      await frames();
      expect(rowOf(container, 0)!.offsetHeight).toBe(90);
      expectFilled(container);
      list.cancelEdit();
      await frames();
      expect(rowOf(container, 0)!.offsetHeight).toBe(24);
      expectFilled(container);
    } finally {
      style.remove();
    }
  });

  it('have a checkbox as high as its row', () => {
    const { container } = mount({
      multiselectable: true,
      rowLabel: (row) => row.title,
      selectionColumn: true,
    });
    const label = rowOf(container, 3)!.querySelector('label')!;
    expect(rowOf(container, 3)!.offsetHeight).toBeGreaterThanOrEqual(80);
    expect(label.offsetHeight).toBe(rowOf(container, 3)!.offsetHeight);
  });

  it('slide from where each row was drawn', () => {
    const { container, list } = mount();
    const places = (): Map<string, number> =>
      new Map(
        [...container.querySelectorAll<HTMLElement>('[data-rowindex]')].map((row) => [
          row.id,
          Number.parseFloat(row.style.transform.slice('translateY('.length)),
        ])
      );
    const before = places();
    const ids = [...before.keys()].slice(0, 3);
    const slides: Array<{ from: number; host: HTMLElement; to: number }> = [];
    const animate = vi.spyOn(Element.prototype, 'animate').mockImplementation(function (
      this: Element,
      keyframes
    ) {
      const [from, to] = (keyframes as Array<{ transform: string }>).map(({ transform }) =>
        Number.parseFloat(transform.slice('translateY('.length))
      );
      slides.push({ from: from!, host: this as HTMLElement, to: to! });
      return { finish() {} } as Animation;
    });
    try {
      // Rows 0, 1 and 2 of 24, 40 and 60 px become 2, 0 and 1.
      const moved = [task(2), task(0), task(1)];
      list.apply({
        changes: moved.map((row, pos) => ({ pos, row })),
        count: 400,
        kind: 'patch',
      });
      const now = places();
      expect(slides.map(({ from, to }) => [from, to])).toEqual([
        [before.get(ids[2]!), 0],
        [before.get(ids[0]!), 60],
        [before.get(ids[1]!), 84],
      ]);
      for (const { host, to } of slides) expect(now.get(host.id)).toBe(to);
    } finally {
      animate.mockRestore();
    }
  });

  it('leave the container as it was', () => {
    const container = document.createElement('div');
    container.style.overflowWrap = 'break-word';
    document.body.append(container);
    const style = container.getAttribute('style');
    const list = createVirtualList<Task>({
      columns,
      container,
      rowHeight: 'auto',
      rowId: (row) => row.id,
    });
    expect(container.getAttribute('style')).not.toBe(style);
    list.dispose();
    expect(container.style.cssText).toBe('overflow-wrap: break-word;');
  });

  it('measure a grid that was hidden when it is shown', async () => {
    const { container, list } = mount();
    container.style.display = 'none';
    await frames();
    list.apply({
      result: { count: 200, rows: tasks(400).slice(200), start: 0 },
      kind: 'reset',
    });
    await frames();
    container.style.display = '';
    await frames();
    expect(rowOf(container, 3)!.offsetHeight).toBe(80);
    expectFilled(container);
  });
});

describe('a grid whose rows cannot grow', () => {
  const FIXED = 32; // calc(1lh + 0.75rem)

  it('without rowId says so once and has rows of one height', () => {
    const container = document.createElement('div');
    container.style.cssText = `font: 16px/${LINE}px monospace; height: 300px; width: 180px`;
    document.body.append(container);
    for (let i = 0; i < 2; i++) {
      const list = createVirtualList<Task>({ columns, container, rowHeight: 'auto' });
      list.apply({ result: { count: 400, rows: tasks(400), start: 0 }, kind: 'reset' });
      expect(rowOf(container, 3)!.offsetHeight).toBe(FIXED);
      list.dispose();
    }
    expect(reports()).toEqual([expect.stringContaining('has no rowId')]);
  });

  it('with more than 1,000,000 rows says so once and has rows of one height', async () => {
    const { container, list } = mount({}, tasks(40));
    expect(rowOf(container, 3)!.offsetHeight).toBe(80);
    list.apply({ count: MAX_GROWING_ROWS, kind: 'count' });
    expect(rowOf(container, 3)!.offsetHeight).toBe(80);
    expect(reports()).toEqual([]);
    list.apply({ count: MAX_GROWING_ROWS + 1, kind: 'count' });
    expect(rowOf(container, 3)!.offsetHeight).toBe(FIXED);
    expect(container.getAttribute('aria-rowcount')).toBe(String(MAX_GROWING_ROWS + 2));
    expect(reports()).toEqual([expect.stringContaining('more than 1,000,000 rows')]);
    // The rows follow the font from now on, as rows of that height do.
    container.style.lineHeight = '40px';
    await frames();
    expect(rowOf(container, 3)!.offsetHeight).toBe(52);
  });
});
