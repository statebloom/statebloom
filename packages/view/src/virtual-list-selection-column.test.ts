// The selection column of `<sb-table>`, `<sb-virtual-list>` and `createVirtualList`: the rows'
// `aria-selected`, the checkboxes and `selection` always say the same. Touch is in
// `virtual-list-selection-column.browser.test.ts`.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { capture } from './diagnostics.js';
import { messageLocale, provideMessages } from './messages.js';
import { defineTable, type TableElement } from './table-element.js';
import { createVirtualList } from './virtual-list.js';
import { defineVirtualList, type VirtualListElement } from './virtual-list-element.js';

interface Task {
  readonly id: string;
  readonly title: string;
}
type Grid = TableElement<Task> | VirtualListElement<Task>;

const tasks = (count: number, from = 0): Task[] =>
  Array.from({ length: count }, (_, i) => ({ id: `t${from + i}`, title: `Task ${from + i}` }));

const TABLE =
  '<sb-table caption="Tasks" row-height="30" multiselectable selection-column></sb-table>';
const LIST =
  '<sb-virtual-list label="Tasks" row-height="30" multiselectable selection-column></sb-virtual-list>';

/** The element of `markup` with its properties, 300px high. */
async function mount(markup: string, options: Partial<TableElement<Task>> = {}): Promise<Grid> {
  document.body.insertAdjacentHTML('beforeend', markup);
  const element = document.body.lastElementChild as Grid;
  element.style.height = '300px';
  Object.assign(element, {
    columns: [{ cell: (row: Task) => row.title, header: 'Task', key: 'title', sortable: true }],
    rowId: (row: Task) => row.id,
    rowLabel: (row: Task) => row.title,
    rows: tasks(8),
    ...options,
  });
  await element.updateComplete;
  return element;
}

const gridOf = (element: Element): HTMLElement =>
  element.querySelector<HTMLElement>('[role="grid"]')!;
const headerBox = (element: Element): HTMLInputElement =>
  element.querySelector<HTMLInputElement>('[role="columnheader"] input')!;
const rowOf = (element: Element, title: string): HTMLElement =>
  [...element.querySelectorAll<HTMLElement>('[data-rowindex]')].find(
    (row) => row.querySelector('.title')!.textContent === title
  )!;
const box = (element: Element, title: string): HTMLInputElement =>
  rowOf(element, title).querySelector('input')!;
const headerState = (element: Element): boolean | 'mixed' => {
  const { checked, indeterminate } = headerBox(element);
  return indeterminate ? 'mixed' : checked;
};

/** The selected ids, after a check that `aria-selected`, the boxes and `selection` agree on them. */
function selection(element: Grid): string[] {
  const rows = [...element.querySelectorAll<HTMLElement>('[data-rowindex]')];
  const marked = rows.filter((row) => row.getAttribute('aria-selected') === 'true');
  expect(rows.filter((row) => row.querySelector('input')!.checked)).toEqual(marked);
  const shown = marked.map((row) => row.querySelector('.title')!.textContent.replace('Task ', 't'));
  const ids = (element.selection ?? []) as readonly string[];
  expect(ids.toSorted()).toEqual(shown.toSorted());
  return ids.toSorted();
}

let events: ReturnType<typeof capture>;
const reports = (): string[] =>
  events.events.filter(({ code }) => code === 'SB409').map(({ message }) => message);

beforeAll(() => {
  defineTable();
  defineVirtualList();
});
beforeEach(() => {
  events = capture();
});
afterEach(() => {
  events.stop();
  provideMessages(undefined);
  messageLocale.set(undefined);
  document.body.replaceChildren();
});

describe.each([
  ['sb-table', TABLE],
  ['sb-virtual-list', LIST],
])('the selection column of <%s>', (_tag, markup) => {
  it('selects several rows with the mouse, and keeps them when another row opens', async () => {
    const element = await mount(markup);
    const opened: unknown[] = [];
    element.addEventListener('row-activate', ({ detail }) => opened.push(detail.rank));
    expect(selection(element)).toEqual([]);
    expect(headerState(element)).toBe(false);

    await userEvent.click(box(element, 'Task 1'));
    expect(selection(element)).toEqual(['t1']);
    await userEvent.click(box(element, 'Task 3').closest('[role="gridcell"]')!, {
      position: { x: 2, y: 2 }, // beside the box
    });
    expect(selection(element)).toEqual(['t1', 't3']);
    expect(headerState(element)).toBe('mixed');
    expect(opened).toEqual([]);

    await userEvent.click(rowOf(element, 'Task 5').querySelector('.title')!);
    expect(opened).toEqual([5]);
    expect(selection(element)).toEqual(['t1', 't3']);

    await userEvent.click(box(element, 'Task 1'));
    expect(selection(element)).toEqual(['t3']);
  });

  it('selects several rows with the keyboard, on the row, on the cell and in the box', async () => {
    const element = await mount(markup);
    element.focus();
    await userEvent.keyboard('{ArrowDown} ');
    expect(selection(element)).toEqual(['t1']);
    await userEvent.keyboard('{ArrowDown}{ArrowRight} ');
    expect(selection(element)).toEqual(['t1', 't2']);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(document.activeElement).toBe(box(element, 'Task 3'));
    await userEvent.keyboard(' ');
    expect(selection(element)).toEqual(['t1', 't2', 't3']);
    await userEvent.keyboard('{Escape}{ArrowLeft}{ArrowDown}{Enter}'); // opens Task 4
    expect(document.activeElement).toBe(gridOf(element));
    expect(selection(element)).toEqual(['t1', 't2', 't3']);
  });

  it('follows a new order, a deleted row and a written selection', async () => {
    const element = await mount(markup);
    box(element, 'Task 1').click();
    box(element, 'Task 6').click();
    element.rows = tasks(8).toReversed();
    await element.updateComplete;
    expect(selection(element)).toEqual(['t1', 't6']);
    element.rows = tasks(6);
    await element.updateComplete;
    expect(selection(element)).toEqual(['t1']);
    element.selection = ['t0', 't2'];
    await element.updateComplete;
    expect(selection(element)).toEqual(['t0', 't2']);
    expect(headerState(element)).toBe('mixed');
    element.selection = tasks(6).map(({ id }) => id);
    await element.updateComplete;
    expect(headerState(element)).toBe(true);
    element.rows = tasks(7);
    await element.updateComplete;
    expect(headerState(element)).toBe('mixed'); // the new row is not selected
    element.selection = [];
    await element.updateComplete;
    expect(selection(element)).toEqual([]);
    expect(headerState(element)).toBe(false);
  });

  it('selects all of a result it has not loaded, and reports the exceptions', async () => {
    const element = await mount(markup, { count: 50_000, rows: tasks(45) });
    const details: unknown[] = [];
    element.addEventListener('selection-change', ({ detail }) => details.push(detail.all));
    await userEvent.click(headerBox(element));
    expect(headerState(element)).toBe(true);
    expect(box(element, 'Task 2').checked).toBe(true);
    await userEvent.click(box(element, 'Task 2'));
    expect(headerState(element)).toBe('mixed');
    expect(details).toEqual([
      { except: [], pending: [] },
      { except: ['t2'], pending: [] },
    ]);
    expect(element.selection).toEqual({ except: ['t2'], pending: [] });
    expect(rowOf(element, 'Task 2').getAttribute('aria-selected')).toBe('false');
    expect(rowOf(element, 'Task 3').getAttribute('aria-selected')).toBe('true');
    await userEvent.click(headerBox(element)); // mixed: selects the rest
    expect(headerState(element)).toBe(true);
    await userEvent.click(headerBox(element));
    expect(selection(element)).toEqual([]);
    // Every loaded row is selected, but not every row is known.
    element.selection = tasks(45).map(({ id }) => id);
    await element.updateComplete;
    expect(headerState(element)).toBe('mixed');
  });

  it('is one Tab stop, and Arrow Up reaches the box in the header', async () => {
    document.body.append(document.createElement('input'));
    const element = await mount(markup);
    const after = document.createElement('input');
    document.body.append(after);
    const stops = [...element.querySelectorAll<HTMLElement>('*')].filter((el) => el.tabIndex >= 0);
    expect(stops).toEqual([gridOf(element)]);
    await userEvent.click(document.querySelector('body > input')!);
    await userEvent.keyboard('{Tab}');
    expect(document.activeElement).toBe(gridOf(element));
    await userEvent.keyboard('{ArrowUp}');
    expect(gridOf(element).getAttribute('aria-activedescendant')).toBe(headerBox(element).id);
    expect(headerBox(element).closest('[data-active-cell]')).not.toBeNull();
    await userEvent.keyboard(' ');
    expect(headerState(element)).toBe(true);
    expect(gridOf(element).getAttribute('aria-activedescendant')).toBe(headerBox(element).id);
    await userEvent.keyboard(' ');
    expect(selection(element)).toEqual([]);
    await userEvent.keyboard('{ArrowDown}');
    expect(gridOf(element).getAttribute('aria-activedescendant')).toBe(rowOf(element, 'Task 0').id);
    await userEvent.keyboard('{Tab}');
    expect(document.activeElement).toBe(after);
  });

  it("takes the grid's keys from a clicked header box", async () => {
    const element = await mount(markup);
    await userEvent.click(headerBox(element));
    await userEvent.keyboard('{ArrowDown}{ArrowDown} ');
    expect(document.activeElement).toBe(gridOf(element));
    expect(element.selection).toEqual({ except: ['t1'], pending: [] });
  });

  it('names every box in the language of the page', async () => {
    const element = await mount(markup);
    await expect.element(headerBox(element)).toHaveAccessibleName('Select all rows');
    await expect.element(box(element, 'Task 4')).toHaveAccessibleName('Select Task 4');
    provideMessages((locale) =>
      locale === 'de'
        ? {
            grid: {
              row: (position, count) => `Zeile ${position} von ${count}`,
              selectAll: 'Alle Zeilen auswählen',
              selectRow: (name) => `${name} auswählen`,
            },
          }
        : undefined
    );
    messageLocale.set('de');
    await expect.element(headerBox(element)).toHaveAccessibleName('Alle Zeilen auswählen');
    await expect.element(box(element, 'Task 4')).toHaveAccessibleName('Task 4 auswählen');
    const names = [...element.querySelectorAll('input')].map((el) => el.getAttribute('aria-label'));
    expect(new Set(names).size).toBe(names.length);
    // The text of one element wins, and may change.
    Object.assign(element, {
      messages: { selectAll: 'Alles', selectRow: (n: string) => `+ ${n}` },
    });
    await expect.element(headerBox(element)).toHaveAccessibleName('Alles');
    await expect.element(box(element, 'Task 4')).toHaveAccessibleName('+ Task 4');
    expect(reports()).toEqual([]);
  });

  it('names a box by the number of its row without a rowLabel, and reports it once', async () => {
    const element = await mount(markup, { rowLabel: undefined });
    await expect.element(box(element, 'Task 4')).toHaveAccessibleName('Select 5');
    expect(reports()).toHaveLength(1);
    expect(reports()[0]).toContain('no rowLabel');
  });

  it('shows no column without multiselectable, and reports it', async () => {
    const element = await mount(markup.replace(' multiselectable', ''));
    expect(element.querySelector('input')).toBeNull();
    expect(gridOf(element).getAttribute('aria-colcount')).toBe('1');
    expect(reports()).toHaveLength(1);
    expect(reports()[0]).toContain('without multiselectable');
    element.multiselectable = true;
    await element.updateComplete;
    expect(headerBox(element)).not.toBeNull();
  });

  it('gives each box a target of 24px or more whatever the theme pads', async () => {
    const style = document.createElement('style');
    style.textContent = '[data-virtual-list] [role="gridcell"] { padding: 10px }';
    const element = await mount(markup, { rowHeight: 24 });
    element.append(style);
    for (const input of element.querySelectorAll('input')) {
      const { height, width } = input.closest('label')!.getBoundingClientRect();
      expect(height).toBeGreaterThanOrEqual(24);
      expect(width).toBeGreaterThanOrEqual(24);
    }
  });

  it('gives focus back to the box when other columns build the grid anew', async () => {
    const element = await mount(markup);
    box(element, 'Task 2').focus();
    const columns = [
      { cell: (row: Task) => row.id, header: 'Id', key: 'id' },
      { cell: (row: Task) => row.title, header: 'Task', key: 'title' },
    ];
    element.columns = columns;
    await element.updateComplete;
    await expect.poll(() => document.activeElement).toBe(box(element, 'Task 2'));
  });
});

describe('the selection column', () => {
  it('shows the selection when a listener undoes the change', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Task>({
      columns: [{ cell: (row) => row.title, key: 'title' }],
      container,
      label: 'Tasks',
      multiselectable: true,
      onSelectionChange: () => list.setSelection(['t0']),
      rowHeight: 30,
      rowId: (row) => row.id,
      rowLabel: (row) => row.title,
      selectionColumn: true,
    });
    list.apply({ result: { count: 3, rows: tasks(3), start: 0 }, kind: 'reset' });
    list.setSelection(['t0']);
    for (const input of container.querySelectorAll('input')) {
      input.click();
      const boxes = [...container.querySelectorAll('input')];
      expect(boxes.map(({ checked }) => checked)).toEqual([false, true, false, false]);
      expect(boxes[0]!.indeterminate).toBe(true);
    }
    list.dispose();
    expect(container.childElementCount).toBe(0);
  });

  it('is not changed by a reset of the form around it', async () => {
    const element = await mount(TABLE);
    const form = document.createElement('form');
    document.body.append(form);
    form.append(element);
    await element.updateComplete;
    box(element, 'Task 1').click();
    form.reset();
    expect(selection(element)).toEqual(['t1']);
  });

  it('comes before sortable headers, which keep their own keys', async () => {
    const element = (await mount(TABLE)) as TableElement<Task>;
    element.focus();
    await userEvent.keyboard('{ArrowUp}{ArrowRight}{Enter}');
    expect(element.sort).toEqual({ columnKey: 'title', direction: 'ascending' });
    await userEvent.keyboard('{Home} ');
    expect(headerState(element)).toBe(true);
    expect(page.getByRole('columnheader').elements()).toHaveLength(2);
  });
});
