// `<sb-virtual-list>` and what it shares with `<sb-table>` (grid-view.ts): a host that knows only the DOM
// writes options, and the cursor, selection, scroll position and row nodes follow the rows.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { html, render } from 'lit-html';
import { batch } from './signals.js';
import type { VirtualListColumn } from './virtual-list.js';
import { defineVirtualList, virtualList, type VirtualListElement } from './virtual-list-element.js';

interface Task {
  readonly id: string;
  readonly status: string;
  readonly title: string;
}

const tasks = (count: number, from = 0): Task[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `t${from + i}`,
    status: 'open',
    title: `Task ${from + i}`,
  }));
const COLUMNS: ReadonlyArray<VirtualListColumn<Task>> = [
  { cell: (row) => row.title, header: 'Title', key: 'title' },
  {
    cell: (row) => row.status,
    edit: {
      options: [
        { label: 'Open', value: 'open' },
        { label: 'Done', value: 'done' },
      ],
      value: (row) => row.status,
    },
    header: 'Status',
    key: 'status',
  },
];
const ROW = 20;

type Options = Partial<VirtualListElement<Task>>;
const options = (rows: ReadonlyArray<Task | null>, extra: Options = {}): Options => ({
  columns: COLUMNS,
  label: 'Tasks',
  rowHeight: ROW,
  rowId: (row) => row.id,
  rows,
  ...extra,
});

/** An element six rows high, header included. */
function mount(initial: Options): VirtualListElement<Task> {
  const element: VirtualListElement<Task> = document.createElement('sb-virtual-list');
  element.style.height = `${6 * ROW}px`;
  Object.assign(element, initial);
  document.body.append(element);
  return element;
}

/** Write options, and wait until they show. */
function show(element: VirtualListElement<Task>, next: Options): Promise<void> {
  Object.assign(element, next);
  return element.updateComplete;
}

const grid = (element: Element): HTMLElement =>
  element.querySelector<HTMLElement>('[role="grid"]')!;
const rowOf = (element: Element, title: string): HTMLElement | undefined =>
  [...element.querySelectorAll<HTMLElement>('[data-rowindex]')].find(
    (row) => row.firstElementChild?.textContent === title
  );
const titles = (element: Element): string[] =>
  [...element.querySelectorAll('[data-rowindex] > .title')].map((cell) => cell.textContent);
const selected = (element: Element): string[] =>
  [...element.querySelectorAll('[aria-selected="true"] > .title')].map((cell) => cell.textContent);
const cursor = (element: Element): string | undefined =>
  element.querySelector('[data-cursor] > .title')?.textContent;

let early: VirtualListElement<Task>;

beforeAll(() => {
  early = document.createElement('sb-virtual-list');
  Object.assign(early, options(tasks(2)));
  document.body.append(early);
  defineVirtualList();
});
afterEach(() => document.body.replaceChildren());

describe('<sb-virtual-list> rendering', () => {
  it('uses options written before the tag was defined', () => {
    expect(titles(early)).toEqual(['Task 0', 'Task 1']);
  });

  it('is one named grid that renders only the rows in view', async () => {
    const element = mount(options(tasks(1000)));
    expect(element.querySelectorAll('[role="grid"]')).toHaveLength(1);
    expect(grid(element).getAttribute('aria-label')).toBe('Tasks');
    expect(grid(element).getAttribute('aria-rowcount')).toBe('1001');
    expect(grid(element).clientHeight).toBe(6 * ROW);
    expect(titles(element).length).toBeLessThan(30);
    await show(element, options(tasks(1000), { label: 'Work' }));
    expect(grid(element).getAttribute('aria-label')).toBe('Work');
  });

  it('shows strings, numbers and DOM nodes, and puts a node back with its row', async () => {
    const nodes = new Map(
      tasks(3).map((row) => {
        const node = document.createElement('b');
        node.textContent = row.title;
        return [row.id, node];
      })
    );
    const columns: ReadonlyArray<VirtualListColumn<Task>> = [
      { cell: (row) => nodes.get(row.id), header: 'Title', key: 'title' },
      { cell: (row) => row.title.length, header: 'Length', key: 'length' },
    ];
    const all = tasks(3);
    const element = mount(options(all, { columns }));
    expect(rowOf(element, 'Task 2')!.querySelector('b')).toBe(nodes.get('t2'));
    expect(rowOf(element, 'Task 2')!.lastElementChild!.textContent).toBe('6');
    await show(element, options(all.slice(2), { columns }));
    expect(titles(element)).toEqual(['Task 2']);
    await show(element, options(all, { columns }));
    expect(titles(element)).toEqual(['Task 0', 'Task 1', 'Task 2']);
    expect(rowOf(element, 'Task 2')!.querySelector('b')).toBe(nodes.get('t2'));
  });

  it('runs the cells again for a new columns array, and not for the same one', async () => {
    const cell = vi.fn((row: Task) => row.title);
    const columns = [{ cell, header: 'Title', key: 'title' }];
    const rows = tasks(2);
    const element = mount(options(rows, { columns }));
    const row = rowOf(element, 'Task 1')!;
    cell.mockClear();
    await show(element, options(rows, { columns }));
    expect(cell).not.toHaveBeenCalled();
    await show(
      element,
      options(rows, {
        columns: [{ cell: (task: Task) => `${task.title}!`, header: 'Title', key: 'title' }],
      })
    );
    expect(titles(element)).toEqual(['Task 0!', 'Task 1!']);
    expect(rowOf(element, 'Task 1!')).toBe(row);
  });
});

describe('<sb-virtual-list> after a write', () => {
  it('keeps focus, cursor, selection and scroll while rows are edited, added and moved', async () => {
    const rows = tasks(100);
    const element = mount(options(rows, { multiselectable: true }));
    await userEvent.click(rowOf(element, 'Task 2')!);
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    grid(element).scrollTop = 30;
    const row = rowOf(element, 'Task 3')!;

    await show(element, options(rows.with(3, { ...rows[3]!, title: 'Renamed' })));
    expect(rowOf(element, 'Renamed')).toBe(row);
    expect(selected(element)).toEqual(['Task 2', 'Renamed']);

    await show(element, options([...tasks(2, 500), ...rows]));
    expect(selected(element)).toEqual(['Task 2', 'Task 3']);
    expect(cursor(element)).toBe('Task 3');
    expect(grid(element).scrollTop).toBe(30);
    expect(document.activeElement).toBe(grid(element));
    await userEvent.keyboard('{ArrowDown}');
    expect(cursor(element)).toBe('Task 4');
  });

  it('leaves an open editor and what was chosen in it alone', async () => {
    const rows = tasks(5);
    const element = mount(options(rows));
    await userEvent.click(rowOf(element, 'Task 1')!);
    element.beginEdit('status');
    const editor = element.querySelector('select')!;
    await userEvent.selectOptions(editor, 'done');
    await show(element, options([...rows], { columns: [...COLUMNS] }));
    expect(element.querySelector('select')).toBe(editor);
    expect(editor.value).toBe('done');
    expect(document.activeElement).toBe(editor);
  });

  it('carries the state into other columns', async () => {
    const element = mount(options(tasks(100), { multiselectable: true }));
    await userEvent.click(rowOf(element, 'Task 3')!);
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    grid(element).scrollTop = 40;
    await expect.poll(() => rowOf(element, 'Task 14')).toBeDefined();
    await show(element, options(tasks(100), { columns: COLUMNS.slice(0, 1) }));
    expect(grid(element).getAttribute('aria-colcount')).toBe('1');
    expect(selected(element)).toEqual(['Task 3', 'Task 4']);
    expect(cursor(element)).toBe('Task 4');
    expect(grid(element).scrollTop).toBe(40);
    expect(document.activeElement).toBe(grid(element));
    const active = grid(element).getAttribute('aria-activedescendant')!;
    expect(document.getElementById(active)).toBe(rowOf(element, 'Task 4'));
  });

  /** Columns with two buttons in the cells of `actions`. */
  const withActions = (header: string): ReadonlyArray<VirtualListColumn<Task>> => [
    COLUMNS[0]!,
    {
      cell: (row) => html`<button>Edit ${row.title}</button><button>Delete ${row.title}</button>`,
      header,
      key: 'actions',
    },
  ];
  const focusedText = (): string | null | undefined => document.activeElement?.textContent;

  it.each([
    ['a renamed column', { columns: withActions('Aktionen') }],
    ['the columns in another order', { columns: withActions('Actions').toReversed() }],
  ])('puts focus back on the control of a cell after %s', async (_name, extra) => {
    const rows = tasks(100);
    const element = mount(options(rows, { columns: withActions('Actions') }));
    grid(element).scrollTop = 40 * ROW;
    await expect.poll(() => rowOf(element, 'Task 42')).toBeDefined();
    const before = rowOf(element, 'Task 42')!.querySelectorAll('button')[1]!;
    before.focus();
    expect(document.activeElement).toBe(before);
    // Two rows more in front, so the row also has another rank.
    await show(element, options([...tasks(2, 500), ...rows], extra));
    expect(grid(element).contains(document.activeElement)).toBe(true);
    await Promise.resolve();
    expect(before.isConnected).toBe(false);
    expect(focusedText()).toBe('Delete Task 42');
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(grid(element));
  });

  it('puts focus back when the options are written in a batch', async () => {
    const element = mount(options(tasks(5), { columns: withActions('Actions') }));
    rowOf(element, 'Task 1')!.querySelector('button')!.focus();
    batch(() => {
      Object.assign(element, options(tasks(5), { columns: withActions('Aktionen') }));
    });
    await element.updateComplete;
    await Promise.resolve();
    expect(focusedText()).toBe('Edit Task 1');
  });

  it('keeps focus on the grid when the cell of the focused control is gone', async () => {
    const element = mount(options(tasks(5), { columns: withActions('Actions') }));
    rowOf(element, 'Task 1')!.querySelector('button')!.focus();
    await show(element, options(tasks(5)));
    await Promise.resolve();
    expect(document.activeElement).toBe(grid(element));
    // Focus in a control leaves the cursor on the first row.
    await userEvent.keyboard('{ArrowDown}');
    expect(cursor(element)).toBe('Task 1');
  });

  it('shows what a blur handler in the cell set while the list is created again', async () => {
    const columns = withActions('Actions');
    const element = mount(options(tasks(5), { columns }));
    const button = rowOf(element, 'Task 1')!.querySelector('button')!;
    button.focus();
    button.addEventListener('blur', () => {
      Object.assign(element, options(tasks(3), { columns: withActions('Newest') }));
    });
    await show(element, options(tasks(4), { columns: withActions('Older') }));
    await Promise.resolve();
    expect(titles(element)).toHaveLength(3);
    expect(element.querySelectorAll('[role="columnheader"]')[1]!.textContent).toBe('Newest');
    expect(grid(element).contains(document.activeElement)).toBe(true);
  });

  it('shows a window of a larger result and asks for the next one', async () => {
    const wanted: Array<[number, number]> = [];
    const element = mount(options(tasks(30), { count: 1000, overscan: 2 }));
    element.addEventListener('window-change', (event) =>
      wanted.push([event.detail.start, event.detail.end])
    );
    grid(element).scrollTop = 100 * ROW;
    await expect.poll(() => wanted.length).toBeGreaterThan(0);
    const [start, end] = wanted.at(-1)!;
    expect(start).toBeGreaterThan(90);
    await show(
      element,
      options(tasks(end - start, start), {
        count: 1000,
        overscan: 2,
        start,
      })
    );
    expect(titles(element)).toContain('Task 100');
  });
});

describe('<sb-virtual-list> selection', () => {
  const many = (
    rows: ReadonlyArray<Task | null>,
    extra: Options = {}
  ): VirtualListElement<Task> => {
    const element = mount(options(rows, { multiselectable: true, ...extra }));
    element.addEventListener('selection-change', (event) =>
      heard(event.detail.all ?? event.detail.ids)
    );
    return element;
  };
  const heard = vi.fn();
  const toggle = (element: Element, title: string): Promise<void> =>
    userEvent.click(rowOf(element, title)!, { modifiers: ['ControlOrMeta'] });
  afterEach(() => heard.mockReset());

  it('shows what the host writes without moving the cursor or reporting it back', async () => {
    const element = many(tasks(10), { selection: ['t1', 't3'] });
    expect(selected(element)).toEqual(['Task 1', 'Task 3']);
    expect(cursor(element)).toBe('Task 0');
    await show(element, { selection: { except: ['t0'] } });
    expect(selected(element)).not.toContain('Task 0');
    expect(selected(element)).toContain('Task 5');
    await show(element, { selection: undefined });
    // With nothing selected, the cursor row is the selected one.
    expect(selected(element)).toEqual(['Task 0']);
    expect(heard).not.toHaveBeenCalled();
  });

  it('follows the user, and is current when the event fires', async () => {
    const element = many(tasks(10), { selection: ['t1'] });
    const read: unknown[] = [];
    element.addEventListener('selection-change', () => read.push(element.selection));
    await toggle(element, 'Task 3');
    expect(read).toEqual([['t1', 't3']]);
    // Another option does not put the host's selection back.
    await show(element, { label: 'Work' });
    expect(selected(element)).toEqual(['Task 1', 'Task 3']);
    await userEvent.keyboard('{ControlOrMeta>}a{/ControlOrMeta}');
    expect(element.selection).toEqual({ except: [], pending: [] });
  });

  it('keeps a row deselected before it loaded, when the host writes back what it read', async () => {
    const loading = [...tasks(3), null, null, null];
    const element = many(loading);
    await userEvent.click(rowOf(element, 'Task 2')!);
    await userEvent.keyboard('{ControlOrMeta>}a{ArrowDown} {/ControlOrMeta}');
    const kept = { except: [], pending: [{ end: 4, start: 3 }] };
    expect(element.selection).toEqual(kept);
    expect(heard).toHaveBeenLastCalledWith(kept);
    // A page that stored it, in an element made anew.
    const restored = many(loading, { selection: structuredClone(element.selection) });
    element.remove();
    await show(restored, { rows: tasks(6) });
    expect(selected(restored)).toEqual(['Task 0', 'Task 1', 'Task 2', 'Task 4', 'Task 5']);
    expect(restored.selection).toEqual({ except: ['t3'], pending: [] });
  });

  it('takes a write of what the host had before the user changed it', async () => {
    const element = many(tasks(10), { selection: ['t1'] });
    await toggle(element, 'Task 3');
    await show(element, { selection: ['t1'] });
    expect(selected(element)).toEqual(['Task 1']);
  });

  it('drops a selected row that left the result, and says so once', async () => {
    const rows = tasks(5);
    const element = many(rows, { selection: ['t1', 't3'] });
    await show(element, { rows: rows.slice(0, 3) });
    expect(heard.mock.calls).toEqual([[['t1']]]);
    expect(element.selection).toEqual(['t1']);
  });

  it('shows new rows and a new selection from one task without a report on the old one', async () => {
    const element = many(tasks(5), { selection: ['t1', 't3'] });
    await show(element, { rows: tasks(5, 100), selection: ['t102'] });
    expect(selected(element)).toEqual(['Task 102']);
    expect(element.selection).toEqual(['t102']);
    expect(heard).not.toHaveBeenCalled();
  });

  it('has one row at a time without `multiselectable`', async () => {
    const element = mount(options(tasks(5), { keymap: { preview: { key: 'Space' } } }));
    element.addEventListener('selection-change', heard);
    await userEvent.click(rowOf(element, 'Task 1')!);
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}{ControlOrMeta>}a{/ControlOrMeta}');
    expect(selected(element)).toEqual(['Task 1']);
    expect(grid(element).hasAttribute('aria-multiselectable')).toBe(false);
    expect(heard).not.toHaveBeenCalled();
    await show(element, { multiselectable: true });
    expect(grid(element).getAttribute('aria-multiselectable')).toBe('true');
    expect(cursor(element)).toBe('Task 1');
  });
});

describe('<sb-virtual-list> events', () => {
  it('reports what the user did', async () => {
    const heard: Array<[string, unknown]> = [];
    const rows = tasks(10);
    const element = mount(
      options(rows, { keymap: { preview: { key: 'Space' } }, multiselectable: true })
    );
    for (const type of [
      'row-activate',
      'cursor-change',
      'edit-commit',
      'row-preview',
      'selection-change',
    ] as const) {
      element.addEventListener(type, (event) => heard.push([type, event.detail]));
    }
    await userEvent.click(rowOf(element, 'Task 1')!);
    expect(heard).toEqual([
      ['cursor-change', { rank: 1, row: rows[1] }],
      ['row-activate', { rank: 1, row: rows[1] }],
    ]);
    heard.length = 0;

    await userEvent.keyboard(' ');
    expect(heard).toEqual([['row-preview', { open: true, rank: 1, row: rows[1] }]]);
    element.closePreview();
    heard.length = 0;

    element.beginEdit('status');
    await userEvent.selectOptions(element.querySelector('select')!, 'done');
    await userEvent.keyboard('{Enter}');
    expect(heard).toEqual([
      ['edit-commit', { columnKey: 'status', rank: 1, row: rows[1], value: 'done' }],
    ]);
    heard.length = 0;

    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(heard.at(-1)).toEqual([
      'selection-change',
      { ids: ['t1', 't2'], pending: [], ranks: [1, 2], rows: [rows[1], rows[2]] },
    ]);
  });
});

describe('<sb-virtual-list> options', () => {
  it('takes attributes, and shows once `rows`, `columns` and `rowId` are there', async () => {
    document.body.innerHTML =
      '<sb-virtual-list label="Tasks" row-height="20" viewport-height="60" overscan="0" start="4" count="50" test-id="tasks"></sb-virtual-list>';
    const element: VirtualListElement<Task> = document.querySelector('sb-virtual-list')!;
    expect(grid(element)).toBeNull();
    await show(element, { columns: COLUMNS, rowId: (row) => row.id, rows: tasks(6, 4) });
    expect(grid(element).getAttribute('aria-rowcount')).toBe('51');
    expect(grid(element).dataset['testid']).toBe('tasks');
    element.selectIndex(4);
    expect(cursor(element)).toBe('Task 4');
  });

  it('renders once for the writes of one task, and before a method that needs them', async () => {
    const rows = tasks(5);
    const element = mount(options(rows));
    const cell = vi.fn((row: Task) => `${row.title}!`);
    element.label = 'Work';
    element.rows = [...rows].toReversed();
    element.columns = [{ cell, header: 'Title', key: 'title' }];
    element.rowHeight = 30;
    element.rows = tasks(3);
    expect(titles(element)).toHaveLength(5);
    await element.updateComplete;
    expect(titles(element)).toEqual(['Task 0!', 'Task 1!', 'Task 2!']);
    expect(cell).toHaveBeenCalledTimes(3);
    element.rows = tasks(9);
    element.selectIndex(8);
    expect(cursor(element)).toBe('Task 8!');
  });

  it('starts anew after a required option was gone', async () => {
    const element = mount(options(tasks(100)));
    element.selectIndex(30);
    await show(element, { rows: undefined });
    expect(element.querySelector('[role="grid"], [data-rowindex]')).toBeNull();
    await show(element, { rows: tasks(100) });
    expect(cursor(element)).toBe('Task 0');
    expect(grid(element).scrollTop).toBe(0);
  });

  it('virtualList() renders it with typed rows and callbacks', async () => {
    const opened: string[] = [];
    const host = document.createElement('div');
    document.body.append(host);
    const draw = (rows: readonly Task[]): void =>
      void render(
        virtualList({
          columns: COLUMNS,
          label: 'Tasks',
          onRowActivate: ({ row }) => opened.push(row?.title ?? 'none'),
          rowHeight: ROW,
          rowId: (row) => row.id,
          rows,
          viewportHeight: 100,
        }),
        host
      );
    draw(tasks(3));
    const element = host.querySelector('sb-virtual-list')!;
    await userEvent.click(rowOf(element, 'Task 2')!);
    expect(opened).toEqual(['Task 2']);
    draw(tasks(4));
    await element.updateComplete;
    expect(titles(element)).toHaveLength(4);
    expect(cursor(element)).toBe('Task 2');
  });
});

/** The ranks of the rendered rows the user can see, in order. */
function ranksInView(element: Element): number[] {
  const view = grid(element).getBoundingClientRect();
  const header = element.querySelector('[role="columnheader"]')!.parentElement!;
  const top = header.getBoundingClientRect().bottom;
  return [...element.querySelectorAll<HTMLElement>('[data-rowindex]')]
    .filter((row) => {
      const box = row.getBoundingClientRect();
      return box.bottom > top && box.top < view.bottom;
    })
    .map((row) => Number(row.dataset['rowindex']))
    .toSorted((a, b) => a - b);
}

describe('<sb-virtual-list> created again while scrolled', () => {
  it.each<[string, Options]>([
    ['overscan', { overscan: 3 }],
    ['multiselectable', { multiselectable: true }],
    ['keymap', { keymap: { keepSelection: true } }],
    ['columns', { columns: COLUMNS.slice(0, 1) }],
  ])('shows the rows in view as soon as a new `%s` shows', async (_, next) => {
    const element = mount(options(tasks(2000)));
    const container = grid(element);
    container.scrollTop = 100 * ROW;
    await expect.poll(() => ranksInView(element)[0]).toBe(100);
    // Chromium reports no scroll when the position is again what the last frame had.
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const windows: Array<{ end: number; start: number }> = [];
    element.addEventListener('window-change', ({ detail }) => windows.push(detail));

    await show(element, next);
    const first = 100;
    const past = first + container.clientHeight / ROW - 1;
    expect(container.scrollTop).toBe(100 * ROW);
    expect(ranksInView(element)).toEqual(Array.from({ length: past - first }, (_, i) => first + i));

    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    expect(windows).toHaveLength(1);
    expect(windows[0]!.start).toBeLessThanOrEqual(first);
    expect(windows[0]!.end).toBeGreaterThanOrEqual(past);
  });
});

describe('<sb-virtual-list> leaving the document', () => {
  it('keeps the list, its focusable grid and its position when it is moved', async () => {
    const element = mount(options(tasks(100)));
    const container = grid(element);
    element.selectIndex(30);
    await expect.poll(() => rowOf(element, 'Task 30')).toBeDefined();
    const { scrollTop } = container;
    expect(scrollTop).toBeGreaterThan(0);
    await new Promise(requestAnimationFrame);
    const section = document.createElement('section');
    document.body.append(section);
    section.append(element);
    await new Promise(requestAnimationFrame);
    expect(grid(element)).toBe(container);
    expect(container.scrollTop).toBe(scrollTop);
    expect(cursor(element)).toBe('Task 30');
  });

  it('stops everything when it stays out, and comes back where it was with the latest rows', async () => {
    const disconnected = vi.spyOn(ResizeObserver.prototype, 'disconnect');
    const element = mount(options(tasks(100)));
    element.selectIndex(30);
    await new Promise(requestAnimationFrame);
    const { scrollTop } = grid(element);
    element.remove();
    await Promise.resolve();
    expect(disconnected).toHaveBeenCalled();
    disconnected.mockRestore();
    expect(element.querySelector('[role="grid"], [data-rowindex], [aria-live]')).toBeNull();
    element.rows = [...tasks(1, 500), ...tasks(100)];
    expect(element.querySelector('[role="grid"]')).toBeNull();
    document.body.append(element);
    expect(grid(element).scrollTop).toBe(scrollTop);
    await expect.poll(() => cursor(element)).toBe('Task 30');
    await userEvent.click(rowOf(element, 'Task 31')!);
    expect(cursor(element)).toBe('Task 31');
  });
});
