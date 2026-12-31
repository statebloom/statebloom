// Keyboard selection and cell navigation of the grid: Ctrl/Cmd+Arrow moves the cursor without
// touching the selection so Space can build a non-contiguous one, Shift extends the range with every
// move key, and Left/Right move an active cell over the columns, which F2/Enter edit where they can.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { type VirtualListColumn, type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
  priority: string;
  status: string;
  title: string;
}

const editor = (field: 'priority' | 'status') => ({
  value: (r: Row) => r[field],
  options: [
    { value: 'a', label: 'A' },
    { value: 'b', label: 'B' },
  ],
});

const plainColumns: VirtualListColumn<Row>[] = [
  { key: 'id', cell: (r) => r.id },
  { key: 'title', cell: (r) => r.title },
];

const editableColumns: VirtualListColumn<Row>[] = [
  { key: 'title', header: 'Title', cell: (r) => r.title },
  { key: 'status', header: 'Status', cell: (r) => r.status, edit: editor('status') },
  { key: 'id', cell: (r) => r.id },
  { key: 'priority', header: 'Priority', cell: (r) => r.priority, edit: editor('priority') },
];

const ROW_H = 20;
let container: HTMLElement;
let currentList: VirtualList<Row> | undefined;

function mount(opts: Partial<Parameters<typeof createVirtualList<Row>>[0]> = {}) {
  container = document.createElement('div');
  document.body.append(container);
  currentList = createVirtualList<Row>({
    container,
    rowHeight: ROW_H,
    columns: plainColumns,
    viewportHeight: 200,
    overscan: 2,
    multiselectable: true,
    ...opts,
  });
  return currentList;
}

function mkRows(n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `t${i}`,
    title: `Task ${i}`,
    status: 'a',
    priority: 'a',
  }));
}

const reset = (rows: Row[]): ProjectionDelta<Row> => ({
  kind: 'reset',
  result: { rows, start: 0, count: rows.length },
});

/** Dispatches a keydown on the grid and returns it, so a test can read `defaultPrevented`. */
const key = (k: string, mods: Partial<KeyboardEventInit> = {}): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods });
  container.dispatchEvent(event);
  return event;
};

const ariaSelected = (rank: number): string | null =>
  container.querySelector(`[data-rowindex="${rank}"]`)?.getAttribute('aria-selected') ?? null;

/** The element `aria-activedescendant` names, resolved through the DOM. */
const activeDescendant = (): HTMLElement | null => {
  const id = container.getAttribute('aria-activedescendant');
  return id === null ? null : document.getElementById(id);
};

afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  container?.remove();
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
});

describe('VirtualList keyboard: non-contiguous selection', () => {
  it.each([['ctrlKey'], ['metaKey']] as const)(
    'Space, %s+ArrowDown twice, Space selects two rows that are not next to each other',
    (mod) => {
      const list = mount();
      list.apply(reset(mkRows(8)));
      key(' ');
      key('ArrowDown', { [mod]: true });
      key('ArrowDown', { [mod]: true });
      expect(list.selectedRank).toBe(2);
      expect(list.selectedRanks).toEqual([0]); // the move left the selection alone
      key(' ');
      expect(list.selectedRanks).toEqual([0, 2]);
      expect(ariaSelected(1)).toBe('false');
    }
  );

  it('Ctrl+Arrow keeps the row the cursor selected and does not select the row it lands on', () => {
    const changes: number[][] = [];
    const list = mount({ onSelectionChange: (ranks) => changes.push(ranks) });
    list.apply(reset(mkRows(8)));
    key('ArrowDown'); // row 1 is selected through the single-select fallback
    expect(ariaSelected(1)).toBe('true');
    key('ArrowDown', { ctrlKey: true });
    key('ArrowDown', { ctrlKey: true });
    expect(list.selectedRank).toBe(3);
    expect(ariaSelected(1)).toBe('true');
    expect(ariaSelected(3)).toBe('false');
    expect(list.selectedRanks).toEqual([1]);
    expect(changes).toEqual([[1]]);
    key(' ', { ctrlKey: true });
    expect(list.selectedRanks).toEqual([1, 3]);
  });

  it('Ctrl+Space toggles the cursor row in and out', () => {
    const list = mount();
    list.apply(reset(mkRows(5)));
    key('ArrowDown', { ctrlKey: true });
    key(' ', { ctrlKey: true });
    expect(list.selectedRanks).toEqual([0, 1]);
    key(' ', { ctrlKey: true });
    expect(list.selectedRanks).toEqual([0]);
  });

  it('Shift+Space selects the band from the anchor to the cursor', () => {
    const list = mount();
    list.apply(reset(mkRows(8)));
    key('ArrowDown'); // anchor at 1
    key('ArrowDown', { ctrlKey: true });
    key('ArrowDown', { ctrlKey: true });
    key('ArrowDown', { ctrlKey: true });
    key(' ', { shiftKey: true });
    expect(list.selectedRanks).toEqual([1, 2, 3, 4]);
  });

  it('a bare arrow still collapses the selection', () => {
    const list = mount();
    list.apply(reset(mkRows(6)));
    key(' ');
    key('ArrowDown');
    key('ArrowDown');
    key(' ');
    expect(list.selectedRanks).toEqual([2]);
  });
});

describe('VirtualList keyboard: Shift extends the range with every move key', () => {
  it('Shift+End and Shift+Home extend from the anchor to the ends', () => {
    const list = mount();
    list.apply(reset(mkRows(6)));
    list.selectIndex(2);
    expect(key('End', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(list.selectedRanks).toEqual([2, 3, 4, 5]);
    expect(list.selectedRank).toBe(5);
    key('Home', { shiftKey: true });
    expect(list.selectedRanks).toEqual([0, 1, 2]);
    expect(list.selectedRank).toBe(0);
  });

  it('Shift+PageDown and Shift+PageUp extend by a page', () => {
    // 100px viewport over 20px rows, one of them the header: a page is 4 rows.
    const list = mount({ viewportHeight: 100 });
    list.apply(reset(mkRows(20)));
    list.selectIndex(3);
    key('PageDown', { shiftKey: true });
    expect(list.selectedRanks).toEqual([3, 4, 5, 6, 7]);
    key('PageUp', { shiftKey: true });
    key('PageUp', { shiftKey: true });
    expect(list.selectedRanks).toEqual([0, 1, 2, 3]);
  });
});

describe('VirtualList keyboard: a page', () => {
  /** The ranks of the rows with a part in view, below the header. */
  const inView = (): number[] => {
    const top = container.querySelector('[aria-rowindex="1"]')!.getBoundingClientRect().bottom;
    const end = container.getBoundingClientRect().top + container.clientHeight;
    return [...container.querySelectorAll<HTMLElement>('[data-rowindex]')]
      .filter((row) => {
        const box = row.getBoundingClientRect();
        return box.bottom > top + 0.5 && box.top < end - 0.5;
      })
      .map((row) => Number(row.dataset.rowindex))
      .sort((a, b) => a - b);
  };

  it.each([
    [200, 20],
    [210, 20],
    [400, 36],
  ])('skips no row in a grid of %i px with rows of %i px', async (height, rowHeight) => {
    const list = mount({ rowHeight, viewportHeight: height });
    container.style.height = `${height}px`;
    list.apply(reset(mkRows(100)));
    container.focus();
    const page = Math.floor(height / rowHeight - 1);
    list.selectIndex(page - 1); // the last row that is whole
    for (let i = 0; i < 3; i++) {
      const from = list.selectedRank;
      await userEvent.keyboard('{PageDown}');
      expect(list.selectedRank).toBe(from + page);
      expect([from, from + 1]).toContain(inView()[0]);
    }
    list.selectIndex(60);
    container.scrollTop = 60 * rowHeight; // the first row in view
    for (let i = 0; i < 3; i++) {
      const from = list.selectedRank;
      await userEvent.keyboard('{PageUp}');
      expect(list.selectedRank).toBe(from - page);
      expect(inView().at(-1)).toBeGreaterThanOrEqual(from - 1);
    }
  });
});

describe('VirtualList keyboard: active cell', () => {
  it.each([
    ['ltr', 'ArrowRight', 'ArrowLeft'],
    ['rtl', 'ArrowLeft', 'ArrowRight'],
  ])('in %s, %s visits every cell of the row and %s goes back to the row', (dir, next, back) => {
    const list = mount({ columns: editableColumns });
    container.dir = dir;
    list.apply(reset(mkRows(4)));
    list.selectIndex(1);
    const row = container.querySelector('[data-rowindex="1"]') as HTMLElement;
    expect(activeDescendant()).toBe(row);

    for (const cell of row.querySelectorAll('[role="gridcell"]')) {
      expect(key(next).defaultPrevented).toBe(true);
      expect(activeDescendant()).toBe(cell);
      expect(cell.hasAttribute('data-active-cell')).toBe(true);
      expect(row.querySelectorAll('[id]')).toHaveLength(1); // only the active cell has an id
    }
    key(next); // stays on the last column
    expect(activeDescendant()).toBe(row.lastElementChild);

    for (let i = 0; i < editableColumns.length; i++) key(back);
    expect(activeDescendant()).toBe(row);
    expect(row.querySelector('[data-active-cell]')).toBeNull();
    expect(list.selectedRank).toBe(1);
    expect(ariaSelected(1)).toBe('true');
    expect(list.selectedRanks).toEqual([]);
  });

  it('Home and End move to the first and last cell while a cell is active, and to the first and last row otherwise', () => {
    const list = mount();
    list.apply(reset(mkRows(6)));
    list.selectIndex(2);
    const row = container.querySelector('[data-rowindex="2"]');
    key('ArrowRight');
    key('End');
    expect(activeDescendant()).toBe(row?.lastElementChild);
    key('Home');
    expect(activeDescendant()).toBe(row?.firstElementChild);
    expect(list.selectedRank).toBe(2);
    key('ArrowLeft'); // back on the row
    key('End');
    expect(list.selectedRank).toBe(5);
    key('Home');
    expect(list.selectedRank).toBe(0);
  });

  it.each([['ctrlKey'], ['metaKey']] as const)(
    '%s+Home/End move to the ends of the grid and leave the selection alone',
    (mod) => {
      const list = mount();
      list.apply(reset(mkRows(6)));
      list.selectIndex(2);
      key(' ');
      expect(key('End', { [mod]: true }).defaultPrevented).toBe(true);
      expect(activeDescendant()).toBe(container.querySelector('[data-rowindex="5"]'));
      key('ArrowRight');
      key('Home', { [mod]: true });
      expect(activeDescendant()).toBe(
        container.querySelector('[data-rowindex="0"]')?.firstElementChild
      );
      key('End', { [mod]: true });
      expect(activeDescendant()).toBe(
        container.querySelector('[data-rowindex="5"]')?.lastElementChild
      );
      expect(list.selectedRanks).toEqual([2]);
    }
  );

  it('Ctrl+Home/End move the cursor of a grid nothing selects in, and select nothing', () => {
    const list = mount({ multiselectable: false });
    list.apply(reset(mkRows(6)));
    key('End', { ctrlKey: true });
    expect(list.selectedRank).toBe(5);
    expect(ariaSelected(5)).toBe('true'); // the cursor row, as in any single-select grid
    expect(list.selectedRanks).toEqual([]);
  });

  it('scrolls a grid wider than its container to the active cell', () => {
    const list = mount();
    container.style.width = '100px';
    container.style.setProperty('--sb-virtual-list-columns', 'repeat(2, 200px)');
    list.apply(reset(mkRows(3)));
    key('ArrowRight');
    expect(container.scrollLeft).toBe(0);
    key('ArrowRight');
    expect(container.scrollLeft).toBe(200);
    key('ArrowLeft');
    expect(container.scrollLeft).toBe(0);
  });

  it('the active column follows the cursor to the next row', () => {
    const list = mount({ columns: editableColumns });
    list.apply(reset(mkRows(4)));
    key('ArrowRight');
    key('ArrowRight');
    key('ArrowDown');
    const cell = activeDescendant();
    expect(cell?.closest('[data-rowindex]')?.getAttribute('data-rowindex')).toBe('1');
    expect(cell?.classList.contains('status')).toBe(true);
    // The row the cursor left sheds its cell id.
    expect(container.querySelector('[data-rowindex="0"] [id]')).toBeNull();
  });

  it('F2 and Enter edit the active cell, not the first editable column', () => {
    const onRowActivate = vi.fn();
    const list = mount({ columns: editableColumns, onRowActivate });
    list.apply(reset(mkRows(4)));
    key('ArrowRight');
    key('End');
    key('F2');
    expect(list.editing).toEqual({ rank: 0, columnKey: 'priority' });
    list.cancelEdit();
    key('Enter');
    expect(list.editing).toEqual({ rank: 0, columnKey: 'priority' });
    expect(onRowActivate).not.toHaveBeenCalled();
  });

  it('on a read-only cell Enter activates the row and F2 edits nothing', () => {
    const onRowActivate = vi.fn();
    const list = mount({ columns: editableColumns, onRowActivate });
    list.apply(reset(mkRows(4)));
    key('ArrowRight');
    key('F2');
    expect(list.editing).toBeNull();
    key('Enter');
    expect(list.editing).toBeNull();
    expect(onRowActivate).toHaveBeenCalledTimes(1);
  });

  it('Enter on the row itself still activates it, and F2 there edits the first editable column', () => {
    const onRowActivate = vi.fn();
    const list = mount({ columns: editableColumns, onRowActivate });
    list.apply(reset(mkRows(4)));
    key('Enter');
    expect(onRowActivate).toHaveBeenCalledTimes(1);
    expect(list.editing).toBeNull();
    key('F2');
    expect(list.editing).toEqual({ rank: 0, columnKey: 'status' });
  });

  it('beginEdit(columnKey) edits that column, and ignores a column that is not editable', () => {
    const list = mount({ columns: editableColumns });
    list.apply(reset(mkRows(4)));
    list.beginEdit('id');
    expect(list.editing).toBeNull();
    list.beginEdit('priority');
    expect(list.editing).toEqual({ rank: 0, columnKey: 'priority' });
  });
});

describe('VirtualList keyboard: keys the grid does not own', () => {
  /** A cell holding a custom-element control with a role and a tabindex, like `sb-toggle`. */
  const toggleColumns: VirtualListColumn<Row>[] = [
    { key: 'title', cell: (r) => r.title },
    {
      key: 'done',
      cell: () => {
        const toggle = document.createElement('x-cell-toggle');
        toggle.setAttribute('role', 'switch');
        toggle.tabIndex = 0;
        return toggle;
      },
    },
  ];

  it('leaves Space, Enter and arrows on a role/tabindex control in a cell to that control', () => {
    const onRowActivate = vi.fn();
    const onSelectionChange = vi.fn();
    const list = mount({ columns: toggleColumns, onRowActivate, onSelectionChange });
    list.apply(reset(mkRows(4)));
    list.selectIndex(1);
    const toggle = container.querySelector('[data-rowindex="1"] x-cell-toggle');
    if (!toggle) throw new Error('no cell control rendered');
    for (const k of [' ', 'Enter', 'ArrowDown', 'End']) {
      const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      toggle.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(onRowActivate).not.toHaveBeenCalled();
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(list.selectedRank).toBe(1);
  });

  it('ignores a key a handler before it already prevented', () => {
    const list = mount();
    list.apply(reset(mkRows(4)));
    const takeKey = (e: Event): void => e.preventDefault();
    document.addEventListener('keydown', takeKey, { capture: true });
    try {
      key('ArrowDown');
      key(' ');
    } finally {
      document.removeEventListener('keydown', takeKey, { capture: true });
    }
    expect(list.selectedRank).toBe(0);
    expect(list.selectedRanks).toEqual([]);
  });

  it.each([
    ['ArrowDown', { altKey: true }],
    ['ArrowUp', { altKey: true }],
    ['PageDown', { ctrlKey: true }],
    ['PageUp', { ctrlKey: true }],
    ['ArrowLeft', { metaKey: true }],
    ['Enter', { ctrlKey: true }],
    ['Enter', { metaKey: true }],
    ['F2', { ctrlKey: true }],
    ['ArrowDown', { ctrlKey: true, shiftKey: true }],
    ['a', { ctrlKey: true, shiftKey: true }],
  ] as const)('leaves %s with %o to the browser', (k, mods) => {
    const onRowActivate = vi.fn();
    const list = mount({ columns: editableColumns, onRowActivate });
    list.apply(reset(mkRows(20)));
    list.selectIndex(5);
    expect(key(k, mods).defaultPrevented).toBe(false);
    expect(list.selectedRank).toBe(5);
    expect(list.selectedRanks).toEqual([]);
    expect(list.editing).toBeNull();
    expect(onRowActivate).not.toHaveBeenCalled();
  });

  it('still takes the chords it maps: Ctrl/Cmd+A, Ctrl/Cmd+Space, Ctrl/Cmd+Arrow Up/Down', () => {
    const list = mount();
    list.apply(reset(mkRows(4)));
    expect(key('ArrowDown', { metaKey: true }).defaultPrevented).toBe(true);
    expect(key(' ', { metaKey: true }).defaultPrevented).toBe(true);
    expect(key('a', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(list.selectedRanks).toEqual([0, 1, 2, 3]);
  });
});

describe('VirtualList: focus and the editor name', () => {
  it('names and announces the cursor row when focus enters the grid', () => {
    const list = mount({ announce: (rank, count) => `${rank + 1}/${count}` });
    list.apply(reset(mkRows(4)));
    expect(container.hasAttribute('aria-activedescendant')).toBe(false);
    container.focus();
    expect(activeDescendant()).toBe(container.querySelector('[data-rowindex="0"]'));
    const live = container.nextElementSibling;
    expect(live?.getAttribute('aria-live')).toBe('polite');
    expect(live?.textContent).toBe('1/4');
  });

  it('names nothing when focus enters an empty grid', () => {
    mount();
    container.focus();
    expect(container.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('Enter activates nothing in an empty grid, and a row that is not loaded in another (#925)', async () => {
    const onRowActivate = vi.fn();
    const list = mount({ onRowActivate });
    list.apply(reset([]));
    container.focus();
    await userEvent.keyboard('{Enter}');
    expect(onRowActivate).not.toHaveBeenCalled();

    list.apply({ kind: 'reset', result: { rows: [], start: 0, count: 3 } });
    await userEvent.keyboard('{Enter}');
    expect(onRowActivate.mock.calls).toEqual([[0, null]]);
  });

  it('labels the inline editor with its column header, else its key', () => {
    const columns: VirtualListColumn<Row>[] = [
      { key: 'status', header: 'Status', cell: (r) => r.status, edit: editor('status') },
      { key: 'priority', cell: (r) => r.priority, edit: editor('priority') },
    ];
    const list = mount({ columns });
    list.apply(reset(mkRows(2)));
    list.beginEdit('status');
    expect(container.querySelector('select.cell-editor')?.getAttribute('aria-label')).toBe(
      'Status'
    );
    list.cancelEdit();
    list.beginEdit('priority');
    expect(container.querySelector('select.cell-editor')?.getAttribute('aria-label')).toBe(
      'priority'
    );
  });
});
