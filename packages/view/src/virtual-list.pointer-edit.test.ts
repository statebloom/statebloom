// Pointer paths into cell editing and multi-selection: a double-click on an editable cell opens its
// editor, a touch tap makes an editable cell active and a second tap on it edits, and a Ctrl/Cmd
// click with nothing explicitly selected keeps the cursor row selected as Ctrl/Cmd+Arrow does.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { type VirtualListColumn, type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
  status: string;
  title: string;
}

const columns: VirtualListColumn<Row>[] = [
  { key: 'title', cell: (r) => r.title },
  {
    key: 'status',
    cell: (r) => r.status,
    edit: {
      value: (r) => r.status,
      options: [
        { value: 'todo', label: 'To do' },
        { value: 'done', label: 'Done' },
      ],
    },
  },
];

const ROW_H = 20;
let container: HTMLElement;
let currentList: VirtualList<Row> | undefined;

function mount(opts: Partial<Parameters<typeof createVirtualList<Row>>[0]> = {}): VirtualList<Row> {
  container = document.createElement('div');
  document.body.append(container);
  currentList = createVirtualList<Row>({
    columns,
    container,
    overscan: 2,
    rowHeight: ROW_H,
    viewportHeight: 100,
    multiselectable: true,
    ...opts,
  });
  const rows = Array.from({ length: 6 }, (_, i) => ({
    id: `t${i}`,
    status: 'todo',
    title: `Task ${i}`,
  }));
  const delta: ProjectionDelta<Row> = { result: { count: 6, rows, start: 0 }, kind: 'reset' };
  currentList.apply(delta);
  return currentList;
}

/** The cell of column `col` (0 title, 1 status) in the row host for `rank`. */
const cell = (rank: number, col: number): Element => {
  const host = container.querySelector(`[data-rowindex="${rank}"]`);
  const el = host?.children[col];
  if (!el) throw new Error(`no cell ${col} in row ${rank}`);
  return el;
};

const press = (el: Element, init: PointerEventInit = {}): void => {
  for (const type of ['pointerdown', 'pointerup']) {
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, ...init }));
  }
};
const dblclick = (el: Element, init: MouseEventInit = {}): void => {
  el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, button: 0, ...init }));
};
const tap = (el: Element): void => {
  const init = { bubbles: true, button: 0, isPrimary: true, pointerId: 1, pointerType: 'touch' };
  el.dispatchEvent(new PointerEvent('pointerdown', init));
  el.dispatchEvent(new PointerEvent('pointerup', init));
};

afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  container?.remove();
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
});

describe('double-click edits an editable cell', () => {
  it('opens the editor of the cell, on the row the click selected', () => {
    const list = mount();
    press(cell(3, 1));
    dblclick(cell(3, 1));
    expect(list.editing).toEqual({ columnKey: 'status', rank: 3 });
    expect(container.querySelector('select.cell-editor')).not.toBeNull();
  });

  it('does nothing on a read-only cell, with a modifier, or on the open editor', () => {
    const list = mount();
    press(cell(2, 0));
    dblclick(cell(2, 0));
    expect(list.editing).toBeNull();

    press(cell(2, 1));
    dblclick(cell(2, 1), { ctrlKey: true });
    dblclick(cell(2, 1), { shiftKey: true });
    expect(list.editing).toBeNull();

    dblclick(cell(2, 1));
    expect(list.editing).toEqual({ columnKey: 'status', rank: 2 });
    const editor = container.querySelector('select.cell-editor')!;
    dblclick(editor);
    expect(list.editing).toEqual({ columnKey: 'status', rank: 2 });
  });
});

describe('a touch tap on an editable cell', () => {
  it('first makes the cell active, then edits it on the next tap without opening the row again', () => {
    const onRowActivate = vi.fn();
    const list = mount({ onRowActivate });
    tap(cell(3, 1));
    expect(list.selectedRank).toBe(3);
    expect(list.editing).toBeNull();
    expect(onRowActivate).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-active-cell]')).toBe(cell(3, 1));

    tap(cell(3, 1));
    expect(list.editing).toEqual({ columnKey: 'status', rank: 3 });
    expect(onRowActivate).toHaveBeenCalledTimes(1);
  });

  it('does not edit a read-only cell, or the same column of another row', () => {
    const list = mount();
    tap(cell(1, 0));
    tap(cell(1, 0));
    expect(list.editing).toBeNull();

    tap(cell(1, 1));
    tap(cell(4, 1)); // another row: it only moves the cursor and the active cell
    expect(list.editing).toBeNull();
    expect(list.selectedRank).toBe(4);
    tap(cell(4, 1));
    expect(list.editing).toEqual({ columnKey: 'status', rank: 4 });
  });
});

describe('a click with no press behind it on an editable cell', () => {
  it('first makes the cell active, then edits it on the next click, as a tap does', () => {
    const onRowActivate = vi.fn();
    const list = mount({ onRowActivate });
    (cell(3, 1) as HTMLElement).click();
    expect(list.selectedRank).toBe(3);
    expect(list.editing).toBeNull();
    expect(onRowActivate).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-active-cell]')).toBe(cell(3, 1));

    (cell(3, 1) as HTMLElement).click();
    expect(list.editing).toEqual({ columnKey: 'status', rank: 3 });
    expect(onRowActivate).toHaveBeenCalledTimes(1);
  });
});

describe('Ctrl/Cmd+click with nothing explicitly selected', () => {
  it.each([['ctrlKey'], ['metaKey']] as const)('keeps the cursor row selected (%s)', (modifier) => {
    const list = mount();
    press(cell(1, 0)); // a plain click moves the cursor to row 1; nothing is explicitly selected
    expect(list.selectedRank).toBe(1);

    press(cell(4, 0), { [modifier]: true });
    expect(list.selectedRanks).toEqual([1, 4]);
    press(cell(2, 0), { [modifier]: true });
    expect(list.selectedRanks).toEqual([1, 2, 4]);
  });

  it('toggles the cursor row on its own when it is the one clicked', () => {
    const list = mount();
    press(cell(0, 0), { ctrlKey: true });
    expect(list.selectedRanks).toEqual([0]);
  });
});
