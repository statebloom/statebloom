// `<sb-virtual-list>` and what it shares with `<sb-table>`: a host that knows only the DOM assigns new
// configurations, and the cursor, selection, scroll position and row nodes follow the rows.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { html } from 'lit-html';
import { batch } from './signals.js';
import type { Column } from './virtual-list.js';
import {
  defineVirtualList,
  type VirtualListConfiguration,
  type VirtualListElement,
} from './virtual-list-element.js';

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
const COLUMNS: ReadonlyArray<Column<Task>> = [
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

const config = (
  rows: ReadonlyArray<Task | null>,
  extra: Partial<VirtualListConfiguration<Task>> = {}
): VirtualListConfiguration<Task> => ({
  columns: COLUMNS,
  label: 'Tasks',
  rowHeight: ROW,
  rowId: (row) => row.id,
  rows,
  ...extra,
});

/** An element six rows high, header included. */
function mount(configuration: VirtualListConfiguration<Task>): VirtualListElement<Task> {
  const element: VirtualListElement<Task> = document.createElement('sb-virtual-list');
  element.style.height = `${6 * ROW}px`;
  element.configuration = configuration;
  document.body.append(element);
  return element;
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
  early.configuration = config(tasks(2));
  document.body.append(early);
  defineVirtualList();
});
afterEach(() => document.body.replaceChildren());

describe('<sb-virtual-list> rendering', () => {
  it('uses a configuration set before the tag was defined', () => {
    expect(titles(early)).toEqual(['Task 0', 'Task 1']);
  });

  it('is one named grid that renders only the rows in view', () => {
    const element = mount(config(tasks(1000)));
    expect(element.querySelectorAll('[role="grid"]')).toHaveLength(1);
    expect(grid(element).getAttribute('aria-label')).toBe('Tasks');
    expect(grid(element).getAttribute('aria-rowcount')).toBe('1001');
    expect(grid(element).clientHeight).toBe(6 * ROW);
    expect(titles(element).length).toBeLessThan(30);
    element.configuration = config(tasks(1000), { label: 'Work' });
    expect(grid(element).getAttribute('aria-label')).toBe('Work');
  });

  it('shows strings, numbers and DOM nodes, and puts a node back with its row', () => {
    const nodes = new Map(
      tasks(3).map((row) => {
        const node = document.createElement('b');
        node.textContent = row.title;
        return [row.id, node];
      })
    );
    const columns: ReadonlyArray<Column<Task>> = [
      { cell: (row) => nodes.get(row.id), header: 'Title', key: 'title' },
      { cell: (row) => row.title.length, header: 'Length', key: 'length' },
    ];
    const all = tasks(3);
    const element = mount(config(all, { columns }));
    expect(rowOf(element, 'Task 2')!.querySelector('b')).toBe(nodes.get('t2'));
    expect(rowOf(element, 'Task 2')!.lastElementChild!.textContent).toBe('6');
    element.configuration = config(all.slice(2), { columns });
    expect(titles(element)).toEqual(['Task 2']);
    element.configuration = config(all, { columns });
    expect(titles(element)).toEqual(['Task 0', 'Task 1', 'Task 2']);
    expect(rowOf(element, 'Task 2')!.querySelector('b')).toBe(nodes.get('t2'));
  });

  it('runs the cells again for a new columns array, and not for the same one', () => {
    const cell = vi.fn((row: Task) => row.title);
    const columns = [{ cell, header: 'Title', key: 'title' }];
    const rows = tasks(2);
    const element = mount(config(rows, { columns }));
    const row = rowOf(element, 'Task 1')!;
    cell.mockClear();
    element.configuration = config(rows, { columns });
    expect(cell).not.toHaveBeenCalled();
    element.configuration = config(rows, {
      columns: [{ cell: (task: Task) => `${task.title}!`, header: 'Title', key: 'title' }],
    });
    expect(titles(element)).toEqual(['Task 0!', 'Task 1!']);
    expect(rowOf(element, 'Task 1!')).toBe(row);
  });
});

describe('<sb-virtual-list> across a new configuration', () => {
  it('keeps focus, cursor, selection and scroll while rows are edited, added and moved', async () => {
    const rows = tasks(100);
    const element = mount(config(rows));
    await userEvent.click(rowOf(element, 'Task 2')!);
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    grid(element).scrollTop = 30;
    const row = rowOf(element, 'Task 3')!;

    element.configuration = config(rows.with(3, { ...rows[3]!, title: 'Renamed' }));
    expect(rowOf(element, 'Renamed')).toBe(row);
    expect(selected(element)).toEqual(['Task 2', 'Renamed']);

    element.configuration = config([...tasks(2, 500), ...rows]);
    expect(selected(element)).toEqual(['Task 2', 'Task 3']);
    expect(cursor(element)).toBe('Task 3');
    expect(grid(element).scrollTop).toBe(30);
    expect(document.activeElement).toBe(grid(element));
    await userEvent.keyboard('{ArrowDown}');
    expect(cursor(element)).toBe('Task 4');
  });

  it('leaves an open editor and what was chosen in it alone', async () => {
    const rows = tasks(5);
    const element = mount(config(rows));
    await userEvent.click(rowOf(element, 'Task 1')!);
    element.beginEdit('status');
    const editor = element.querySelector('select')!;
    await userEvent.selectOptions(editor, 'done');
    element.configuration = config([...rows], { columns: [...COLUMNS] });
    expect(element.querySelector('select')).toBe(editor);
    expect(editor.value).toBe('done');
    expect(document.activeElement).toBe(editor);
  });

  it('carries the state into other columns', async () => {
    const element = mount(config(tasks(100)));
    await userEvent.click(rowOf(element, 'Task 3')!);
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    grid(element).scrollTop = 40;
    await expect.poll(() => rowOf(element, 'Task 14')).toBeDefined();
    element.configuration = config(tasks(100), { columns: COLUMNS.slice(0, 1) });
    expect(grid(element).getAttribute('aria-colcount')).toBe('1');
    expect(selected(element)).toEqual(['Task 3', 'Task 4']);
    expect(cursor(element)).toBe('Task 4');
    expect(grid(element).scrollTop).toBe(40);
    expect(document.activeElement).toBe(grid(element));
    const active = grid(element).getAttribute('aria-activedescendant')!;
    expect(document.getElementById(active)).toBe(rowOf(element, 'Task 4'));
  });

  /** Columns with two buttons in the cells of `actions`. */
  const withActions = (header: string): ReadonlyArray<Column<Task>> => [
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
    ['another row height', { columns: withActions('Actions'), rowHeight: ROW + 4 }],
    ['the columns in another order', { columns: withActions('Actions').toReversed() }],
  ])('puts focus back on the control of a cell after %s', async (_name, extra) => {
    const rows = tasks(100);
    const element = mount(config(rows, { columns: withActions('Actions') }));
    grid(element).scrollTop = 40 * ROW;
    await expect.poll(() => rowOf(element, 'Task 42')).toBeDefined();
    const before = rowOf(element, 'Task 42')!.querySelectorAll('button')[1]!;
    before.focus();
    expect(document.activeElement).toBe(before);
    // Two rows more in front, so the row also has another rank.
    element.configuration = config([...tasks(2, 500), ...rows], extra);
    expect(grid(element).contains(document.activeElement)).toBe(true);
    await Promise.resolve();
    expect(before.isConnected).toBe(false);
    expect(focusedText()).toBe('Delete Task 42');
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(grid(element));
  });

  it('puts focus back when the configuration is set in a batch', async () => {
    const element = mount(config(tasks(5), { columns: withActions('Actions') }));
    rowOf(element, 'Task 1')!.querySelector('button')!.focus();
    batch(() => {
      element.configuration = config(tasks(5), { columns: withActions('Aktionen') });
    });
    await Promise.resolve();
    expect(focusedText()).toBe('Edit Task 1');
  });

  it('keeps focus on the grid when the cell of the focused control is gone', async () => {
    const element = mount(config(tasks(5), { columns: withActions('Actions') }));
    rowOf(element, 'Task 1')!.querySelector('button')!.focus();
    element.configuration = config(tasks(5));
    await Promise.resolve();
    expect(document.activeElement).toBe(grid(element));
    // Focus in a control leaves the cursor on the first row.
    await userEvent.keyboard('{ArrowDown}');
    expect(cursor(element)).toBe('Task 1');
  });

  it('shows what a blur handler in the cell set while the list is created again', async () => {
    const columns = withActions('Actions');
    const element = mount(config(tasks(5), { columns }));
    const button = rowOf(element, 'Task 1')!.querySelector('button')!;
    button.focus();
    button.addEventListener('blur', () => {
      element.configuration = config(tasks(3), { columns: withActions('Newest') });
    });
    element.configuration = config(tasks(4), { columns: withActions('Older') });
    await Promise.resolve();
    expect(titles(element)).toHaveLength(3);
    expect(element.querySelectorAll('[role="columnheader"]')[1]!.textContent).toBe('Newest');
    expect(grid(element).contains(document.activeElement)).toBe(true);
  });

  it('shows a window of a larger result and asks for the next one', async () => {
    const wanted: Array<[number, number]> = [];
    const element = mount(config(tasks(30), { count: 1000, overscan: 2 }));
    element.addEventListener('window-change', (event) =>
      wanted.push([event.detail.start, event.detail.end])
    );
    grid(element).scrollTop = 100 * ROW;
    await expect.poll(() => wanted.length).toBeGreaterThan(0);
    const [start, end] = wanted.at(-1)!;
    expect(start).toBeGreaterThan(90);
    element.configuration = config(tasks(end - start, start), {
      count: 1000,
      overscan: 2,
      start,
    });
    expect(titles(element)).toContain('Task 100');
  });
});

describe('<sb-virtual-list> selection owned by the host', () => {
  it('shows it without moving the cursor or reporting it back', () => {
    const onSelectionChange = vi.fn();
    const rows = tasks(10);
    const element = mount(config(rows, { onSelectionChange, selection: ['t1', 't3'] }));
    expect(selected(element)).toEqual(['Task 1', 'Task 3']);
    expect(cursor(element)).toBe('Task 0');
    element.configuration = config(rows, { onSelectionChange, selection: { except: ['t0'] } });
    expect(selected(element)).not.toContain('Task 0');
    expect(selected(element)).toContain('Task 5');
    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it('does not undo the user when the host renders again with what it had', async () => {
    const rows = tasks(10);
    const element = mount(config(rows, { selection: ['t1'] }));
    let reported: readonly string[] = [];
    element.addEventListener('selection-change', (event) => {
      reported = event.detail.ids;
    });
    await userEvent.click(rowOf(element, 'Task 3')!, { modifiers: ['ControlOrMeta'] });
    expect(reported).toEqual(['t1', 't3']);
    element.configuration = config(rows, { selection: ['t1'] });
    expect(selected(element)).toEqual(['Task 1', 'Task 3']);
    element.configuration = config(rows, { selection: reported });
    expect(selected(element)).toEqual(['Task 1', 'Task 3']);
    element.configuration = config(rows, { selection: ['t2'] });
    expect(selected(element)).toEqual(['Task 2']);
  });
});

describe('<sb-virtual-list> callbacks and events', () => {
  it('reports each through both, with the same data', async () => {
    const calls: unknown[][] = [];
    const heard: Array<[string, unknown]> = [];
    const record =
      (name: string) =>
      (...args: unknown[]): void => {
        calls.push([name, ...args]);
      };
    const rows = tasks(10);
    const element = mount(
      config(rows, {
        keymap: { preview: { key: 'Space', onPreview: record('preview') } },
        multiselectable: true,
        onActivate: record('activate'),
        onEditCommit: record('edit'),
        onSelect: record('cursor'),
      })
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
    expect(calls).toEqual([
      ['cursor', 1, rows[1]],
      ['activate', 1, rows[1]],
    ]);
    expect(heard).toEqual([
      ['cursor-change', { rank: 1, row: rows[1] }],
      ['row-activate', { rank: 1, row: rows[1] }],
    ]);
    calls.length = heard.length = 0;

    await userEvent.keyboard(' ');
    expect(calls).toEqual([['preview', 1, rows[1], true]]);
    expect(heard).toEqual([['row-preview', { open: true, rank: 1, row: rows[1] }]]);
    element.closePreview();
    calls.length = heard.length = 0;

    element.beginEdit('status');
    await userEvent.selectOptions(element.querySelector('select')!, 'done');
    await userEvent.keyboard('{Enter}');
    const commit = { columnKey: 'status', rank: 1, row: rows[1], value: 'done' };
    expect(calls).toEqual([['edit', commit]]);
    expect(heard).toEqual([['edit-commit', commit]]);
    heard.length = 0;

    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(heard.at(-1)).toEqual([
      'selection-change',
      { ids: ['t1', 't2'], ranks: [1, 2], rows: [rows[1], rows[2]] },
    ]);
  });
});

describe('<sb-virtual-list> leaving the document', () => {
  it('keeps the list, its focusable grid and its position when it is moved', async () => {
    const element = mount(config(tasks(100)));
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
    const element = mount(config(tasks(100)));
    element.selectIndex(30);
    await new Promise(requestAnimationFrame);
    const { scrollTop } = grid(element);
    element.remove();
    await Promise.resolve();
    expect(disconnected).toHaveBeenCalled();
    disconnected.mockRestore();
    expect(element.querySelector('[role="grid"], [data-rowindex], [aria-live]')).toBeNull();
    element.configuration = config([...tasks(1, 500), ...tasks(100)]);
    expect(element.querySelector('[role="grid"]')).toBeNull();
    document.body.append(element);
    expect(grid(element).scrollTop).toBe(scrollTop);
    await expect.poll(() => cursor(element)).toBe('Task 30');
    await userEvent.click(rowOf(element, 'Task 31')!);
    expect(cursor(element)).toBe('Task 31');
  });
});
