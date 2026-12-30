// A row height that follows the font (`rowHeight: 'calc(1lh + 0.75rem)'`): no line is cut, the reader keeps
// the place, the focus and the open editor, and a number of pixels costs nothing more than before.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { capture } from './diagnostics.js';
import { defineTable, type TableElement } from './table-element.js';
import { createTable } from './table.js';
import { tallFont } from './tall-font.test.support.js';
import { createVirtualList, type VirtualList } from './virtual-list.js';
import { defineVirtualList, type VirtualListElement } from './virtual-list-element.js';

interface Task {
  readonly id: string;
  readonly status: string;
  readonly title: string;
}
type Grid = TableElement<Task> | VirtualListElement<Task>;

const RELATIVE = 'calc(1lh + 0.75rem)';
const ROWS = 500;
const tasks: readonly Task[] = Array.from({ length: ROWS }, (_, i) => ({
  id: `t${i}`,
  status: 'open',
  title: `Task ${i}`,
}));
const buttons = new Map<string, HTMLButtonElement>();
const columns = [
  { cell: (row: Task) => row.title, header: 'Task gy', key: 'title', sortable: true },
  {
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
  },
  {
    cell: (row: Task) => {
      const button = buttons.get(row.id) ?? document.createElement('button');
      button.textContent = 'Go';
      buttons.set(row.id, button);
      return button;
    },
    header: 'Action',
    key: 'action',
  },
];

const frames = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
};
const gridOf = (element: Element): HTMLElement =>
  element.querySelector<HTMLElement>('[role="grid"]')!;
const headerOf = (element: Element): HTMLElement =>
  element.querySelector('[role="columnheader"]')!.parentElement!;
const rowsOf = (element: Element): HTMLElement[] => [
  ...element.querySelectorAll<HTMLElement>('[data-rowindex]'),
];
const rowOf = (element: Element, rank: number): HTMLElement =>
  element.querySelector<HTMLElement>(`[data-rowindex="${rank}"]`)!;

/** The first row in view and the share of it that is scrolled away, from where it is drawn. */
function place(element: Element): { rank: number; share: number } {
  const top = gridOf(element).getBoundingClientRect().top + headerOf(element).offsetHeight;
  const row = rowsOf(element)
    .toSorted((a, b) => Number(a.dataset['rowindex']) - Number(b.dataset['rowindex']))
    .find((host) => host.getBoundingClientRect().bottom > top + 1)!;
  const box = row.getBoundingClientRect();
  return { rank: Number(row.dataset['rowindex']), share: (top - box.top) / box.height };
}

async function mount(
  tag: 'sb-table' | 'sb-virtual-list',
  options: Partial<TableElement<Task>> = {},
  height = '300px',
  parent: Element = document.body
): Promise<Grid> {
  const element = document.createElement(tag) as Grid;
  element.style.height = height;
  Object.assign(element, {
    caption: 'Tasks',
    columns,
    label: 'Tasks',
    rowHeight: RELATIVE,
    rowId: (row: Task) => row.id,
    rows: tasks,
    ...options,
  });
  parent.append(element);
  await element.updateComplete;
  return element;
}

let events: ReturnType<typeof capture>;
const reports = (): string[] =>
  events.events.filter(({ code }) => code === 'SB410').map(({ message }) => message);
const root = document.documentElement;
const style = document.createElement('style');

beforeAll(() => {
  defineTable();
  defineVirtualList();
});
beforeEach(() => {
  events = capture();
  document.head.append(style);
  document.body.style.lineHeight = '1.5';
});
afterEach(() => {
  events.stop();
  buttons.clear();
  document.body.replaceChildren();
  document.body.removeAttribute('style');
  root.style.removeProperty('font-size');
  style.textContent = '';
  style.remove();
});

describe.each(['sb-table', 'sb-virtual-list'] as const)('a relative row height of <%s>', (tag) => {
  /** The cells and headers whose line, or whose text, is higher than the row. */
  const cut = (element: Element): string[] =>
    [headerOf(element), ...rowsOf(element)].flatMap((row) =>
      [...row.querySelectorAll<HTMLElement>(':is(.title, .status)')]
        .filter((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          const text = range.getBoundingClientRect();
          const box = row.getBoundingClientRect();
          return (
            cell.scrollHeight > cell.clientHeight ||
            Number.parseFloat(getComputedStyle(cell).lineHeight) > row.clientHeight ||
            text.top < box.top - 0.5 ||
            text.bottom > box.bottom + 0.5
          );
        })
        .map((cell) => cell.textContent)
    );

  it('cuts no line at 200% text with WCAG 1.4.12 spacing', async () => {
    const element = await mount(tag);
    const pixels = await mount(tag, { rowHeight: 28 });
    root.style.fontSize = '200%';
    style.textContent =
      '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }';
    await frames();
    expect(rowsOf(element).length).toBeGreaterThan(3);
    expect(cut(element)).toEqual([]);
    // The same check finds the rows of a fixed height too low.
    expect(cut(pixels)).toContain('Task 0');
    expect(cut(pixels)).toContain('Task gy');
  });

  const PLACES = { start: 0, 'start of a row': 1, middle: 0.5, end: 1 } as const;
  it.each([
    ['start', '300px'],
    ['start of a row', '300px'],
    ['middle', '300px'],
    ['end', '300px'],
    // The viewport grows with the rows, so the browser moves the position back before the list can act.
    ['end', '18.75rem'],
  ] as const)('keeps the place at the %s in a grid %s high', async (where, height) => {
    const element = await mount(tag, {}, height);
    const grid = gridOf(element);
    const most = grid.scrollHeight - grid.clientHeight;
    grid.scrollTop = where === 'start of a row' ? 40 * 36 : Math.floor(most * PLACES[where]);
    if (where === 'middle') grid.scrollTop += 9;
    await frames();
    const before = place(element);
    const hosts = new Map(rowsOf(element).map((row) => [row.dataset['rowindex'], row]));
    const cells = new Map(rowsOf(element).map((row) => [row.dataset['rowindex'], row.children[0]]));

    root.style.fontSize = '200%';
    await frames();
    expect(headerOf(element).offsetHeight).toBe(72);
    expect(rowsOf(element).map((row) => row.offsetHeight)).toContain(72);
    const after = place(element);
    expect(after.rank).toBe(before.rank);
    expect(after.share).toBeCloseTo(before.share, 1);
    for (const row of rowsOf(element)) {
      const rank = row.dataset['rowindex'];
      if (!hosts.has(rank)) continue;
      expect(row).toBe(hosts.get(rank));
      expect(row.children[0]).toBe(cells.get(rank));
    }

    root.style.removeProperty('font-size');
    await frames();
    expect(headerOf(element).offsetHeight).toBe(36);
    expect(place(element).rank).toBe(before.rank);
  });

  it('keeps focus on a control and in an open editor that the taller rows push out of view', async () => {
    const element = await mount(tag, { overscan: 0 });
    gridOf(element).scrollTop = 100 * 36;
    await frames();
    const button = rowOf(element, 106).querySelector('button')!;
    button.focus();
    await frames(); // WebKit brings a newly focused element into view a moment later
    root.style.fontSize = '200%';
    await frames();
    expect(document.activeElement).toBe(button);
    expect(rowOf(element, 106).contains(button)).toBe(true);
    expect(place(element).rank).toBe(100);

    element.selectIndex(104);
    element.beginEdit('status');
    await frames();
    const editor = element.querySelector('select')!;
    expect(document.activeElement).toBe(editor);
    editor.value = 'done';
    root.style.fontSize = '300%';
    await frames();
    expect(document.activeElement).toBe(editor);
    expect(editor.value).toBe('done');
    const committed = vi.fn();
    element.addEventListener('edit-commit', ({ detail }) => committed(detail.rank, detail.value));
    await userEvent.keyboard('{Enter}');
    expect(committed).toHaveBeenCalledExactlyOnceWith(104, 'done');
  });

  it.each(['an open editor', 'focus in a cell'])(
    'shows as few rows as fit again after the height changed with %s',
    async (use) => {
      const element = await mount(tag, { overscan: 0, rowHeight: 36 }, '600px');
      if (use === 'an open editor') {
        element.selectIndex(2);
        element.beginEdit('status');
      } else rowOf(element, 2).querySelector('button')!.focus();
      element.rowHeight = 30;
      await element.updateComplete;
      await userEvent.keyboard('{Escape}');
      expect(document.activeElement).toBe(gridOf(element));
      element.style.height = '120px';
      await frames();
      expect(rowsOf(element)).toHaveLength(4); // three below the header, and one for a cut row
    }
  );

  it('changes `rowHeight` in place', async () => {
    const element = await mount(tag, { rowHeight: 36 });
    gridOf(element).scrollTop = 100 * 36 + 18;
    await frames();
    const row = rowOf(element, 102);
    const button = row.querySelector('button')!;
    button.focus();
    for (const [rowHeight, height] of [
      [24, 24],
      ['4rem', 64],
      [36, 36],
    ] as const) {
      element.rowHeight = rowHeight;
      await element.updateComplete;
      expect(row.offsetHeight).toBe(height);
      await frames(); // nor does the browser move the position after the change
      expect(rowOf(element, 102)).toBe(row);
      expect(document.activeElement).toBe(button);
      expect(row.offsetHeight).toBe(height);
      expect(headerOf(element).offsetHeight).toBe(height);
      expect(place(element).rank).toBe(100);
      expect(place(element).share).toBeCloseTo(0.5, 1);
    }
    // Rows of a number of pixels do not follow the font.
    root.style.fontSize = '200%';
    await frames();
    expect(row.offsetHeight).toBe(36);
  });

  it('keeps the place in rows when it is created again with another height', async () => {
    const element = await mount(tag);
    gridOf(element).scrollTop = 100 * 36 + 18;
    await frames();
    element.remove();
    await Promise.resolve();
    root.style.fontSize = '200%';
    document.body.append(element);
    await frames();
    expect(place(element).rank).toBe(100);
    expect(place(element).share).toBeCloseTo(0.5, 1);
    Object.assign(element, { overscan: 2, rowHeight: 24 });
    await element.updateComplete;
    expect(place(element).rank).toBe(100);
    expect(place(element).share).toBeCloseTo(0.5, 1);
  });

  it('gets its height when a hidden grid is shown', async () => {
    root.style.fontSize = '200%';
    const section = document.createElement('section');
    section.style.display = 'none';
    document.body.append(section);
    const element = await mount(tag);
    section.append(element);
    await frames();
    section.style.display = '';
    await frames();
    expect(headerOf(element).offsetHeight).toBe(72);
    expect(new Set(rowsOf(element).map((row) => row.offsetHeight))).toEqual(new Set([72]));
    expect(rowOf(element, 1).offsetTop).toBe(0);
    expect(rowOf(element, 1).style.transform).toBe('translateY(72px)');
    expect(events.events.filter(({ code }) => code === 'SB410')).toEqual([]);
  });

  it('gets its height when a grid that was first connected hidden is shown', async () => {
    root.style.fontSize = '200%';
    const section = document.createElement('section');
    section.style.display = 'none';
    document.body.append(section);
    const element = await mount(tag, {}, '300px', section);
    await frames();
    expect(headerOf(element).offsetHeight).toBe(0); // it has had no layout yet
    section.style.display = '';
    await frames();
    expect(headerOf(element).offsetHeight).toBe(72);
    expect(new Set(rowsOf(element).map((row) => row.offsetHeight))).toEqual(new Set([72]));
    expect(rowOf(element, 1).style.transform).toBe('translateY(72px)');
    expect(gridOf(element).scrollHeight).toBe(72 * (ROWS + 1));
    expect(cut(element)).toEqual([]);
    expect(events.events.filter(({ code }) => code === 'SB410')).toEqual([]);
  });

  it('keeps the checkboxes a target of 24 by 24 px under a small font', async () => {
    const element = await mount(tag, {
      multiselectable: true,
      rowHeight: '1lh',
      rowLabel: (row: Task) => row.title,
      selectionColumn: true,
    });
    element.style.fontSize = '10px';
    await frames();
    for (const label of element.querySelectorAll('label')) {
      const { height, width } = label.getBoundingClientRect();
      expect(height).toBeGreaterThanOrEqual(24);
      expect(width).toBeGreaterThanOrEqual(24);
    }
  });

  it.each([
    ['2.25rm'],
    ['50%'],
    ['calc(10% + 1rem)'],
    ['min-content'],
    ['0px'],
    ['calc(1px - 1rem)'],
  ])('reports the height %s once and shows rows that cut nothing', async (rowHeight) => {
    const element = await mount(tag, { rowHeight });
    await frames();
    root.style.fontSize = '125%';
    await frames();
    expect(reports()).toEqual([expect.stringContaining(JSON.stringify(rowHeight))]);
    expect(headerOf(element).offsetHeight).toBe(45);
    expect(rowOf(element, 1).offsetHeight).toBe(45);
    element.rowHeight = '30%';
    await element.updateComplete;
    expect(reports()).toHaveLength(1);
  });

  it.each(['0', '-5'])(
    'reports row-height="%s" once and shows rows that cut nothing',
    async (value) => {
      const element = document.createElement(tag) as Grid;
      element.setAttribute('row-height', value);
      element.style.height = '200px';
      const label = 'Tasks';
      const rowId = (row: Task): string => row.id;
      Object.assign(element, { caption: label, columns, label, rowId, rows: tasks });
      document.body.append(element);
      await element.updateComplete;
      await frames();
      expect(reports()).toEqual([expect.stringContaining(`the row height ${value},`)]);
      expect(rowOf(element, 1).offsetHeight).toBe(36);
      expect(rowsOf(element).length).toBeLessThan(60);
    }
  );

  it('reports auto once when the page has not enabled rows that grow', async () => {
    const element = await mount(tag, { rowHeight: 'auto' });
    await frames();
    expect(rowOf(element, 1).offsetHeight).toBe(36);
    element.rowHeight = 20;
    await element.updateComplete;
    element.rowHeight = 'auto';
    await element.updateComplete;
    expect(rowOf(element, 1).offsetHeight).toBe(36);
    const setup = events.events.filter(({ code }) => code === 'SB411');
    expect(setup.map(({ message }) => message)).toEqual([
      expect.stringContaining('call enableGrowingRows()'),
    ]);
    expect(reports()).toEqual([]);
  });

  it('takes pixels and a length from the attribute', async () => {
    const element = await mount(tag);
    for (const [text, value, height] of [
      ['20', 20, 20],
      ['2.5rem', '2.5rem', 40],
      [' 24 ', 24, 24],
    ] as const) {
      element.setAttribute('row-height', text);
      await element.updateComplete;
      expect(element.rowHeight).toBe(value);
      expect(rowOf(element, 0).offsetHeight).toBe(height);
    }
  });
});

describe('what the row height follows', () => {
  const rowHeight = (element: Element): number => rowOf(element, 0).offsetHeight;

  it('the root size, and the font size and line height of the grid', async () => {
    const element = await mount('sb-table');
    expect(rowHeight(element)).toBe(36);
    root.style.fontSize = '20px';
    await expect.poll(() => rowHeight(element)).toBe(45);
    element.style.fontSize = '30px';
    await expect.poll(() => rowHeight(element)).toBe(60);
    element.style.lineHeight = '2';
    await expect.poll(() => rowHeight(element)).toBe(75);
  });

  it('a web font that loads', async () => {
    const element = await mount('sb-table');
    element.style.font = '20px Tall, monospace';
    await frames();
    const before = rowHeight(element);
    expect(before).toBeLessThan(80);
    const url = URL.createObjectURL(new Blob([tallFont()]));
    style.textContent = `@font-face { font-family: Tall; src: url(${url}); }`;
    await expect.poll(() => rowHeight(element)).toBe(80 + 12);
    URL.revokeObjectURL(url);
  });

  it('rounds a fraction of a pixel up', async () => {
    const element = await mount('sb-table', { rowHeight: '30.25px' });
    expect(rowHeight(element)).toBe(31);
    expect(rowOf(element, 2).style.transform).toBe('translateY(62px)');
  });
});

describe('createVirtualList and createTable', () => {
  const make = (
    create: 'list' | 'table',
    rowHeight: number | string
  ): { container: HTMLElement; list: VirtualList<Task> } => {
    const container = document.createElement('div');
    container.style.height = '300px';
    document.body.append(container);
    const options = { caption: 'Tasks', columns, container, label: 'Tasks', rowHeight };
    const list = create === 'list' ? createVirtualList(options) : createTable(options).list;
    list.apply({ result: { count: ROWS, rows: [...tasks], start: 0 }, kind: 'reset' });
    return { container, list };
  };

  it.each(['list', 'table'] as const)('adds nothing to a %s with a height in pixels', (create) => {
    const observe = vi.spyOn(ResizeObserver.prototype, 'observe');
    const computed = vi.spyOn(globalThis, 'getComputedStyle');
    const listen = vi.spyOn(document.fonts, 'addEventListener');
    try {
      const { container, list } = make(create, 36);
      const header = container.firstElementChild!;
      expect(observe.mock.calls.map(([target]) => target)).toEqual([
        container,
        header,
        ...header.children,
      ]);
      expect(computed).not.toHaveBeenCalled();
      expect(listen).not.toHaveBeenCalled();
      const parts = [...container.children].map(({ tagName }) => tagName);
      expect(container.style.overflowAnchor).toBe('');
      list.destroy();
      container.remove();

      const relative = make(create, RELATIVE);
      expect(listen).toHaveBeenCalled();
      expect([...relative.container.children].map(({ tagName }) => tagName)).toEqual(parts);
      relative.list.destroy();
      expect(relative.container.style.overflowAnchor).toBe('');
    } finally {
      observe.mockRestore();
      computed.mockRestore();
      listen.mockRestore();
    }
  });

  it('setRowHeight() changes the height in place, and asks for the rows then in view', async () => {
    const asked = vi.fn();
    const container = document.createElement('div');
    container.style.height = '360px';
    document.body.append(container);
    const list = createVirtualList<Task>({
      columns,
      container,
      label: 'Tasks',
      onWindowChange: asked,
      overscan: 0,
      rowHeight: 36,
    });
    list.apply({ result: { count: ROWS, rows: [...tasks], start: 0 }, kind: 'reset' });
    container.scrollTop = 50 * 36;
    await frames();
    const row = rowOf(container, 52);
    asked.mockClear();
    list.setRowHeight('18px');
    expect(container.scrollTop).toBe(50 * 18);
    expect(rowOf(container, 52)).toBe(row);
    expect(asked).toHaveBeenLastCalledWith(50, 70);
    await userEvent.click(row);
    await userEvent.keyboard('{PageDown}');
    expect(list.selectedRank).toBe(71); // 19 rows below the header
    list.destroy();
  });

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])(
    'renders the rows in view for the height %d, at creation and after setRowHeight() (#927)',
    async (rowHeight) => {
      const asked = vi.fn();
      const container = document.createElement('div');
      container.style.height = '200px';
      document.body.append(container);
      const list = createVirtualList<Task>({
        columns,
        container,
        label: 'Tasks',
        onWindowChange: asked,
        rowHeight,
      });
      list.apply({ result: { count: ROWS, rows: [...tasks], start: 0 }, kind: 'reset' });
      container.scrollTop = 1000;
      await frames();
      expect(rowsOf(container).length).toBeLessThan(60);
      expect(rowOf(container, 30).offsetHeight).toBe(36);
      list.setRowHeight(20);
      list.setRowHeight(rowHeight);
      container.scrollTop = 2000;
      await frames();
      expect(rowsOf(container).length).toBeLessThan(60);
      expect(asked).toHaveBeenCalled();
      expect(asked.mock.calls.flat().every(Number.isFinite)).toBe(true);
      expect(reports()).toHaveLength(1);
      list.destroy();
    }
  );
});
