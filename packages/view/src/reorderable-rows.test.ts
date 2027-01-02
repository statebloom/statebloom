// The handles of `<sb-table>`, `<sb-virtual-list>` and `createVirtualList`: the menu, the keys, what is announced,
// where the cursor and the column go, and rows that are only loaded in part. Dragging is in
// `reorderable-rows.browser.test.ts`.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { capture } from './diagnostics.js';
import { pointerKind } from './pointer-kind.test.support.js';
import { watchTints } from './reorder-tint.test.support.js';
import { enableReorderableRows } from './reorderable-rows.js';
import { defineTable, type TableElement } from './table-element.js';
import { createVirtualList, type ItemMoveDetail } from './virtual-list.js';
import { defineVirtualList, type VirtualListElement } from './virtual-list-element.js';

interface Task {
  readonly id: string;
  readonly title: string;
}
type Grid = TableElement<Task> | VirtualListElement<Task>;

const tasks = (count: number, from = 0): Task[] =>
  Array.from({ length: count }, (_, i) => ({ id: `t${from + i}`, title: `Task ${from + i}` }));

/** The application's part: the row goes between the neighbours it is told of. */
function reordered(rows: readonly Task[], { id, nextId, previousId }: ItemMoveDetail): Task[] {
  const rest = rows.filter((row) => row.id !== id);
  const at =
    previousId == null
      ? rest.findIndex((row) => row.id === nextId)
      : rest.findIndex((row) => row.id === previousId) + 1;
  return rest.toSpliced(
    at,
    0,
    rows.find((row) => row.id === id)!
  );
}

const TAGS = ['sb-table', 'sb-virtual-list'] as const;
interface Mounted {
  readonly element: Grid;
  readonly grid: HTMLElement;
  readonly moves: ItemMoveDetail[];
}

async function mount(
  options: Partial<TableElement<Task>> = {},
  { answers = true, tag = 'sb-table' }: { answers?: boolean; tag?: (typeof TAGS)[number] } = {}
): Promise<Mounted> {
  const element = document.createElement(tag) as Grid;
  element.style.cssText = 'height: 300px; width: 400px';
  Object.assign(element, {
    caption: 'Tasks',
    columns: [{ cell: (row: Task) => row.title, header: 'Task', key: 'title', sortable: true }],
    label: 'Tasks',
    reorderColumn: true,
    rowHeight: 30,
    rowId: (row: Task) => row.id,
    rowLabel: (row: Task) => row.title,
    rows: tasks(8),
    ...options,
  });
  const moves: ItemMoveDetail[] = [];
  element.addEventListener('item-move', ({ detail }) => {
    moves.push(detail);
    if (answers) element.rows = reordered(element.rows as Task[], detail);
  });
  document.body.append(element);
  await element.updateComplete;
  return { element, grid: element.querySelector('[role="grid"]')!, moves };
}

const rowsOf = (element: Element): HTMLElement[] =>
  [...element.querySelectorAll<HTMLElement>('[data-rowindex]')].sort(
    (a, b) => Number(a.dataset.rowindex) - Number(b.dataset.rowindex)
  );
const shown = (element: Element): string =>
  rowsOf(element)
    .map((row) => row.querySelector('.title')!.textContent.replace('Task ', ''))
    .join(' ');
const handle = (element: Element, title: string): HTMLElement =>
  [...element.querySelectorAll<HTMLElement>('.sb-reorder button')].find(
    (button) => button.getAttribute('aria-label') === `Reorder ${title}`
  )!;
const active = (grid: Element): Element | null =>
  document.getElementById(grid.getAttribute('aria-activedescendant') ?? '');
const live = (element: Element): string =>
  element.querySelector('[aria-live="polite"]')!.textContent;
const choice = (name: string) => page.getByRole('menuitem', { name });
const keys = (element: Element): string[] =>
  [...element.querySelectorAll('[role="columnheader"]')].map((cell) => cell.classList[1]!);

let events: ReturnType<typeof capture>;
const reports = (): string[] => events.events.map(({ message }) => message);

beforeAll(() => {
  defineTable();
  defineVirtualList();
});
beforeEach(() => {
  events = capture();
  pointerKind(false);
});
afterEach(() => {
  events.stop();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('shows no handles and says why, until the application turns them on', async () => {
  const { element } = await mount();
  expect(keys(element)).toEqual(['title']);
  expect(reports()).toEqual([expect.stringContaining('call enableReorderableRows()')]);
  enableReorderableRows();
  const second = await mount();
  expect(keys(second.element)).toEqual(['sb-reorder', 'title']);
  expect(reports()).toHaveLength(1);
});

describe.each(TAGS)('%s', (tag) => {
  beforeAll(() => enableReorderableRows());

  it('names the menu after its row, and no choice says keys that work on the grid alone', async () => {
    const { element, grid } = await mount({}, { tag });
    for (const title of ['Task 1', 'Task 3', 'Task 2']) {
      await userEvent.click(handle(element, title));
      expect(page.getByRole('menu').element()).toHaveAccessibleName(`Reorder ${title}`);
      const choices = page.getByRole('menuitem').elements();
      expect(choices).toHaveLength(4);
      for (const item of choices) expect(item).not.toHaveAttribute('aria-keyshortcuts');
      await userEvent.keyboard('{Escape}');
    }
    expect(grid).toHaveAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
  });

  it('moves the cursor row with Alt and an arrow, with the focus on the grid', async () => {
    const { element, grid, moves } = await mount({}, { tag });
    expect(grid).toHaveAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
    grid.focus();
    await userEvent.keyboard('{ArrowDown}{Alt>}{ArrowDown}{ArrowDown}{/Alt}');
    await element.updateComplete;
    expect(moves).toEqual([
      { from: 1, id: 't1', nextId: 't3', previousId: 't2', to: 2 },
      { from: 2, id: 't1', nextId: 't4', previousId: 't3', to: 3 },
    ]);
    expect(shown(element)).toBe('0 2 3 1 4 5 6 7');
    expect(document.activeElement).toBe(grid);
    expect(active(grid)).toBe(rowsOf(element)[3]);
    await expect.poll(() => live(element)).toBe('Task 1, moved to position 4 of 8');
  });

  it('moves a row by the menu of its handle, and comes back to the grid', async () => {
    const { element, grid, moves } = await mount({}, { tag });
    await userEvent.click(handle(element, 'Task 2'));
    expect(handle(element, 'Task 2')).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(choice('Move to bottom').element());
    await element.updateComplete;
    expect(moves).toEqual([{ from: 2, id: 't2', nextId: null, previousId: 't7', to: 7 }]);
    expect(shown(element)).toBe('0 1 3 4 5 6 7 2');
    expect(document.activeElement).toBe(grid);
    expect(active(grid)).toBe(rowsOf(element)[7]);
    expect(element.querySelector('[aria-expanded="true"]')).toBeNull();
    await expect.poll(() => live(element)).toBe('Task 2, moved to position 8 of 8');
  });

  it('opens the menu with Enter on the cell of the handle', async () => {
    const { element, grid } = await mount({}, { tag });
    grid.focus();
    await userEvent.keyboard('{ArrowRight}{Enter}');
    await expect.element(choice('Move down')).toHaveFocus();
    expect(choice('Move up').element()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('{Enter}');
    await element.updateComplete;
    expect(shown(element)).toBe('1 0 2 3 4 5 6 7');
    expect(document.activeElement).toBe(grid);
    expect(active(grid)).toBe(handle(element, 'Task 0').closest('[role="gridcell"]'));
    await userEvent.keyboard('{Enter}{Escape}');
    expect(document.activeElement).toBe(grid);
  });
});

describe('moves that are not shown at once', () => {
  it('count from each other, and the cursor stays on its row', async () => {
    const { element, grid, moves } = await mount({}, { answers: false });
    grid.focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{ArrowDown}{ArrowDown}{/Alt}');
    expect(moves.map(({ from, to }) => [from, to])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
    expect(shown(element)).toBe('0 1 2 3 4 5 6 7');
    element.rows = moves.reduce<Task[]>(reordered, tasks(8));
    await element.updateComplete;
    expect(shown(element)).toBe('1 2 3 0 4 5 6 7');
    expect(active(grid)).toBe(rowsOf(element)[3]);
  });

  it('are refused by cancelling the event, and undone when `commitMove` rejects', async () => {
    const commitMove = vi.fn(() => Promise.reject(new Error('offline')));
    const { element, grid, moves } = await mount({ commitMove }, { answers: false });
    grid.focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(commitMove).toHaveBeenCalledWith(moves[0]);
    await expect
      .poll(() => live(element))
      .toBe('Task 0 could not be moved. It is at position 1 of 8');
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(moves[1]).toEqual(moves[0]);
    element.addEventListener('item-move', (event) => event.preventDefault());
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(commitMove).toHaveBeenCalledTimes(2);
  });

  it('mark the row once it is back when they could not be stored, and not when they were refused', async () => {
    const tinted = (element: Element): string[] =>
      rowsOf(element)
        .filter((row) =>
          row
            .getAnimations()
            .some(({ effect }) =>
              (effect as KeyframeEffect).getKeyframes().some((frame) => 'outlineColor' in frame)
            )
        )
        .map((row) => row.querySelector('.title')!.textContent);
    let fail = (): void => {};
    const commitMove = (): Promise<void> =>
      new Promise((_, reject) => (fail = () => reject(new Error('offline'))));
    const { element, grid } = await mount({ commitMove });
    grid.focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(shown(element)).toBe('1 0 2 3 4 5 6 7');
    fail();
    await expect.poll(() => live(element)).toContain('could not be moved');
    expect(tinted(element)).toEqual([]);
    element.rows = tasks(8);
    await element.updateComplete;
    expect(tinted(element)).toEqual(['Task 0']);
    element.commitMove = () => {
      throw new Error('full');
    };
    element.addEventListener('item-move', () => (element.rows = tasks(8)));
    const tints = watchTints();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Alt>}{ArrowDown}{/Alt}');
    await element.updateComplete;
    expect(tints().map((row) => row.querySelector('.title')!.textContent)).toEqual(['Task 2']);
    await expect.poll(() => tinted(element)).toEqual([]);
    element.addEventListener('item-move', (event) => event.preventDefault());
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(tints()).toHaveLength(1);
  });

  it('say where the row is when it can go no further', async () => {
    const { element, grid, moves } = await mount();
    grid.focus();
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(moves).toEqual([]);
    await expect.poll(() => live(element)).toBe('Task 0, position 1 of 8');
  });
});

describe('rows that are loaded in part', () => {
  it('go to an end past rows that are not loaded, and the cursor goes along', async () => {
    const all = tasks(1000);
    const { element, grid, moves } = await mount(
      { count: 1000, rows: all.slice(0, 40), start: 0 },
      { answers: false }
    );
    let data = all;
    element.addEventListener('window-change', ({ detail: { end, start } }) => {
      element.start = start;
      element.rows = data.slice(start, end);
    });
    await userEvent.click(handle(element, 'Task 3'));
    await userEvent.click(choice('Move to bottom').element());
    expect(moves).toEqual([{ from: 3, id: 't3', nextId: null, previousId: undefined, to: 999 }]);
    data = [...all.toSpliced(3, 1), all[3]!];
    element.rows = data.slice(element.start, element.start + 40);
    await expect.poll(() => active(grid)?.textContent).toContain('Task 3');
    expect(active(grid)).toHaveAttribute('data-rowindex', '999');
    expect(document.activeElement).toBe(grid);
  });

  it('has no handle for a row that is not loaded', async () => {
    const { element } = await mount({ rows: [...tasks(3), null, ...tasks(2, 4)] });
    expect(element.querySelectorAll('.sb-reorder button')).toHaveLength(5);
  });
});

it('moves no row while the table is sorted, and says so', async () => {
  const { element, grid, moves } = await mount({
    sort: { columnKey: 'title', direction: 'ascending' },
  });
  const text = 'Clear the sort to move rows';
  expect(handle(element, 'Task 1')).toHaveAttribute('aria-disabled', 'true');
  expect(handle(element, 'Task 1')).toHaveAttribute('title', text);
  expect(grid).not.toHaveAttribute('aria-keyshortcuts');
  grid.focus();
  await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
  await expect.poll(() => live(element)).toBe(text);
  await userEvent.click(handle(element, 'Task 1'), { force: true });
  expect(page.getByRole('menu').query()).toBeNull();
  expect(moves).toEqual([]);
  (element as TableElement<Task>).sort = null;
  await element.updateComplete;
  expect(handle(element, 'Task 1')).not.toHaveAttribute('aria-disabled');
  await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
  expect(moves).toHaveLength(1);
});

describe('the side of the handles', () => {
  const options = { multiselectable: true, selectionColumn: true };

  it('is the start for a fine pointer and the end for a coarse one, in the document too', async () => {
    const change = pointerKind(true);
    const { element, grid } = await mount(options);
    expect(keys(element)).toEqual(['sb-selection', 'title', 'sb-reorder']);
    const cellKeys = (): string[] =>
      [...rowsOf(element)[0]!.children].map((cell) => cell.classList[1]!);
    expect(cellKeys()).toEqual(keys(element));
    grid.focus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(active(grid)).toHaveClass('sb-reorder');

    change(false);
    expect(keys(element)).toEqual(['sb-reorder', 'sb-selection', 'title']);
    expect(cellKeys()).toEqual(keys(element));
    for (const row of [grid.querySelector('[role="row"]')!, ...rowsOf(element)]) {
      expect([...row.children].map((cell) => cell.ariaColIndex)).toEqual(['1', '2', '3']);
    }
    expect(active(grid)).toHaveClass('sb-reorder');
    await userEvent.keyboard('{ArrowRight}');
    expect(active(grid)).toHaveClass('sb-selection');
    await userEvent.keyboard(' ');
    expect(element.selection).toEqual(['t0']);
    expect(rowsOf(element)[0]!.querySelector('input')!.checked).toBe(true);

    change(true);
    expect(keys(element)).toEqual(['sb-selection', 'title', 'sb-reorder']);
    await userEvent.click(rowsOf(element)[2]!.querySelector('input')!);
    expect(element.selection).toEqual(['t0', 't2']);
  });

  it.each(['ltr', 'rtl'])(
    'is at the edge of the grid in %s, beside columns of any kind',
    async (dir) => {
      pointerKind(true);
      const columns = [1, 2, 3].map((n) => ({
        cell: (row: Task) => `${row.title}.${n}`,
        header: `H${n}`,
        key: n === 1 ? 'title' : `k${n}`,
      }));
      const { element, grid } = await mount({ ...options, columns });
      element.dir = dir;
      const style = document.createElement('style');
      element.append(style);
      const isAtEnd = async (): Promise<void> => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const view = grid.getBoundingClientRect();
        const box = handle(element, 'Task 1.1') ?? element.querySelectorAll('.sb-reorder')[2]!;
        const { left, right } = box.getBoundingClientRect();
        const gap = dir === 'rtl' ? left - view.left : view.left + grid.clientWidth - right;
        expect(Math.abs(gap)).toBeLessThan(1);
      };
      await isAtEnd();
      style.textContent = '.k2 { display: none !important }';
      await isAtEnd();
      style.textContent = '';
      // Wider than the grid: the handles stick, and the keys keep cells clear of them.
      element.gridTemplateColumns = 'repeat(3, 250px)';
      await element.updateComplete;
      await isAtEnd();
      expect(getComputedStyle(element.querySelectorAll('.sb-reorder')[1]!).position).toBe('sticky');
      grid.focus();
      await userEvent.keyboard('{ArrowRight}{End}');
      await isAtEnd();
    }
  );
});

it('works in a list that the page makes itself, and leaves nothing behind', async () => {
  const container = document.createElement('div');
  container.style.height = '200px';
  document.body.append(container);
  const before = container.cloneNode();
  let rows = tasks(5);
  const list = createVirtualList<Task>({
    columns: [{ cell: (row) => row.title, key: 'title' }],
    container,
    onItemMove(move) {
      if (move.id === 't4') return false;
      rows = reordered(rows, move);
      list.apply({ kind: 'reset', result: { count: 5, rows, start: 0 } });
    },
    reorderColumn: true,
    rowHeight: 30,
    rowId: (row) => row.id,
  });
  list.apply({ kind: 'reset', result: { count: 5, rows, start: 0 } });
  container.focus();
  await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
  expect(shown(container)).toBe('1 0 2 3 4');
  await userEvent.keyboard('{End}{Alt>}{ArrowUp}{/Alt}');
  expect(shown(container)).toBe('1 0 2 3 4');
  list.dispose();
  container.blur();
  expect(document.body.children).toHaveLength(1);
  expect(container.getAttributeNames().sort()).toEqual(
    (before as Element).getAttributeNames().sort()
  );
});
