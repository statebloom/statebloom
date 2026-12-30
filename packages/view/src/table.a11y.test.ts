// a11y + behavior coverage for the headless Table primitive. Unlike
// Select/RadioGroup/ToggleGroup/Accordion (native compound parts, ADR-0010), Table is a
// data/config-driven primitive that composes `createVirtualList` (ADR-0010 §5: simple/config
// primitives stay config-object). What it adds over virtual-list is narrow: sortable column headers
// (`aria-sort` + an operable affordance + an `onSortChange` hook), an accessible name (caption), and
// pass-through of virtual-list's selection/activate hooks.
//
// These tests assert exactly that seam:
//  1. the grid has an accessible name from the caption;
//  2. sortable columnheaders expose `aria-sort` and cycle it (none→ascending→descending→none) on
//     click, and on Enter/Space once the header row has the grid's focus (ArrowUp from the first
//     row, Left/Right between headers, ArrowDown back), firing `onSortChange(columnKey, direction)`;
//     the grid stays one Tab stop;
//  3. non-sortable columnheaders have no `aria-sort` and are not reachable;
//  4. single-sort: sorting a second column resets the first back to `none`;
//  5. the composed virtual-list renders the body rows (role=row/gridcell) — proving composition,
//     not duplication — and header/body share the same column count;
//  6. selection is delegated, not reimplemented: virtual-list's `aria-multiselectable`/
//     `aria-selected` seam and `onSelectionChange` still work through the Table.
// Every assertion is on DOM/ARIA structure, never pixels.
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { createTable, type TableColumn, type TableHandle } from './table.js';

interface Row {
  id: string;
  status: string;
  title: string;
}

const columns: TableColumn<Row>[] = [
  { cell: (r) => r.id, header: 'ID', key: 'id', sortable: true },
  { cell: (r) => r.title, header: 'Title', key: 'title', sortable: true },
  { cell: (r) => r.status, header: 'Status', key: 'status' }, // not sortable
];

const ROW_H = 20;
let container: HTMLElement;
// Undisposed instances leave virtual-list's per-row effects + listeners live for the rest of the
// file; disposing in afterEach keeps each test's Table fully torn down (mirrors virtual-list.a11y).
let current: TableHandle<Row> | undefined;

function mount(opts: Partial<Parameters<typeof createTable<Row>>[0]> = {}): TableHandle<Row> {
  container = document.createElement('div');
  document.body.append(container);
  current = createTable<Row>({
    caption: 'Tasks',
    columns,
    container,
    overscan: 2,
    rowHeight: ROW_H,
    viewportHeight: 100,
    multiselectable: true,
    ...opts,
  });
  return current;
}

function mkRows(start: number, n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `t${start + i}`,
    status: 'todo',
    title: `Task ${start + i}`,
  }));
}

const reset = (start: number, rows: Row[], count: number): ProjectionDelta<Row> => ({
  result: { count, rows, start },
  kind: 'reset',
});

/** The header row virtual-list renders is `role="row"` + `aria-rowindex="1"`. */
const headerRow = (): HTMLElement =>
  container.querySelector<HTMLElement>('[role="row"][aria-rowindex="1"]')!;

const headerCell = (colIndex: number): HTMLElement =>
  headerRow().querySelector<HTMLElement>(`[role="columnheader"][aria-colindex="${colIndex}"]`)!;

/** A key press on the focused grid; cancelable, so a key a handler takes reads as defaultPrevented. */
const press = (k: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...init });
  container.dispatchEvent(event);
  return event;
};

/** The header cell `aria-activedescendant` names, or null when it names anything else. */
const focusedHeader = (): HTMLElement | null => {
  const id = container.getAttribute('aria-activedescendant');
  const cell = id === null ? null : document.getElementById(id);
  return cell?.getAttribute('role') === 'columnheader' ? cell : null;
};

afterEach(() => {
  current?.dispose();
  current = undefined;
  container?.remove();
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
});

describe('Table — accessible name (caption)', () => {
  it('gives the role="grid" container an accessible name from the caption', () => {
    mount({ caption: 'Team backlog' });
    expect(container.getAttribute('role')).toBe('grid');
    expect(container.getAttribute('aria-label')).toBe('Team backlog');
  });
});

describe('Table — sortable columnheaders (net-new over virtual-list)', () => {
  it('sortable headers start at aria-sort="none" and are not Tab stops', () => {
    mount();
    expect(headerCell(1).getAttribute('aria-sort')).toBe('none');
    expect(headerCell(2).getAttribute('aria-sort')).toBe('none');
    // The grid is the one Tab stop: no header carries a tabindex or a nested control.
    expect(container.getAttribute('tabindex')).toBe('0');
    expect(container.querySelector('[tabindex]')).toBeNull();
    expect(headerCell(1).querySelector('[role="button"]')).toBeNull();
    expect(headerCell(1).textContent).toBe('ID');
  });

  it('describes each sortable header as activatable, without changing its name or text', async () => {
    mount();
    await expect.element(headerCell(1)).toHaveAccessibleDescription('Activate to sort');
    await expect.element(headerCell(2)).toHaveAccessibleDescription('Activate to sort');
    await expect.element(headerCell(3)).not.toHaveAccessibleDescription();
    await expect.element(headerCell(1)).toHaveAccessibleName('ID');
  });

  it('takes the sort description from its messages and removes it on destroy', async () => {
    const table = mount({ messages: { sort: 'Sortieren' } });
    await expect.element(headerCell(1)).toHaveAccessibleDescription('Sortieren');
    table.dispose();
    current = undefined;
    expect(container.textContent).not.toContain('Sortieren');
  });

  it('non-sortable headers have no aria-sort and cannot take the header focus', () => {
    mount();
    expect(headerCell(3).hasAttribute('aria-sort')).toBe(false);
    press('ArrowUp');
    press('End');
    expect(focusedHeader()).toBe(headerCell(2));
  });

  it('a click cycles none→ascending→descending→none and fires onSortChange each step', () => {
    const calls: Array<[string, string]> = [];
    mount({ onSortChange: (columnKey, direction) => calls.push([columnKey, direction]) });
    const cell = headerCell(1);

    cell.click();
    expect(cell.getAttribute('aria-sort')).toBe('ascending');
    cell.click();
    expect(cell.getAttribute('aria-sort')).toBe('descending');
    cell.click();
    expect(cell.getAttribute('aria-sort')).toBe('none');

    expect(calls).toEqual([
      ['id', 'ascending'],
      ['id', 'descending'],
      ['id', 'none'],
    ]);
  });

  it('ArrowUp from the first row moves to the first sortable header, and nowhere else', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 5), 5));
    const rowBefore = container.getAttribute('aria-activedescendant');

    const event = press('ArrowUp');
    expect(event.defaultPrevented).toBe(true);
    expect(focusedHeader()).toBe(headerCell(1));
    expect(headerCell(1).hasAttribute('data-active-cell')).toBe(true);
    expect(headerCell(2).hasAttribute('data-active-cell')).toBe(false);
    expect(list.list.selectedRank).toBe(0);
    expect(rowBefore).not.toBe(container.getAttribute('aria-activedescendant'));

    // From a later row, ArrowUp is the list's own move.
    press('ArrowDown'); // back to the rows
    press('ArrowDown');
    press('ArrowDown');
    expect(list.list.selectedRank).toBe(2);
    press('ArrowUp');
    expect(list.list.selectedRank).toBe(1);
    expect(focusedHeader()).toBeNull();
  });

  it('Left/Right/Home/End move among the sortable headers and stop at the ends', () => {
    mount().apply(reset(0, mkRows(0, 3), 3));
    press('ArrowUp');
    press('ArrowLeft');
    expect(focusedHeader()).toBe(headerCell(1));
    press('ArrowRight');
    expect(focusedHeader()).toBe(headerCell(2));
    press('ArrowRight'); // the third column is not sortable
    expect(focusedHeader()).toBe(headerCell(2));
    press('Home');
    expect(focusedHeader()).toBe(headerCell(1));
    press('End');
    expect(focusedHeader()).toBe(headerCell(2));
    expect(headerCell(1).hasAttribute('data-active-cell')).toBe(false);
  });

  it('ArrowUp from a cell moves to its own column header, and ArrowDown back to the cell', () => {
    mount().apply(reset(0, mkRows(0, 3), 3));
    press('ArrowRight');
    press('ArrowRight');
    const cell = container.getAttribute('aria-activedescendant');
    press('ArrowUp');
    expect(focusedHeader()).toBe(headerCell(2));
    press('ArrowDown');
    expect(container.getAttribute('aria-activedescendant')).toBe(cell);
    press('ArrowRight'); // the third column is not sortable: the header last used
    press('ArrowUp');
    expect(focusedHeader()).toBe(headerCell(2));
  });

  it('Left/Right follow the mirrored columns in a right-to-left page', () => {
    mount().apply(reset(0, mkRows(0, 3), 3));
    container.dir = 'rtl';
    press('ArrowUp');
    press('ArrowLeft');
    expect(focusedHeader()).toBe(headerCell(2));
    press('ArrowRight');
    expect(focusedHeader()).toBe(headerCell(1));
  });

  it('Enter and Space sort the focused header, advancing aria-sort and firing onSortChange', () => {
    const calls: Array<[string, string]> = [];
    const table = mount({
      onSortChange: (columnKey, direction) => calls.push([columnKey, direction]),
    });
    table.apply(reset(0, mkRows(0, 3), 3));
    press('ArrowUp');
    press('ArrowRight');

    const enter = press('Enter');
    expect(enter.defaultPrevented).toBe(true);
    expect(headerCell(2).getAttribute('aria-sort')).toBe('ascending');
    press(' ');
    expect(headerCell(2).getAttribute('aria-sort')).toBe('descending');

    expect(calls).toEqual([
      ['title', 'ascending'],
      ['title', 'descending'],
    ]);
    expect(focusedHeader()).toBe(headerCell(2)); // sorting keeps the header focused
  });

  it('every sortable header can be reached and sorted from the keyboard', () => {
    const calls: string[] = [];
    mount({
      onSortChange: (columnKey, direction) => calls.push(`${columnKey}:${direction}`),
    }).apply(reset(0, mkRows(0, 3), 3));
    press('ArrowUp');
    press('Enter');
    press('ArrowRight');
    press('Enter');
    expect(calls).toEqual(['id:ascending', 'title:ascending']);
    // Single-sort: the second header's sort reset the first.
    expect(headerCell(1).getAttribute('aria-sort')).toBe('none');
    expect(headerCell(2).getAttribute('aria-sort')).toBe('ascending');
  });

  it('Enter and Space on a header neither activate nor select the cursor row, and no key moves it', () => {
    const sorts: string[] = [];
    const activations: unknown[] = [];
    const selections: unknown[] = [];
    const list = mount({
      onRowActivate: (rank) => activations.push(rank),
      onSelectionChange: (ranks) => selections.push(ranks),
      onSortChange: (columnKey, direction) => sorts.push(`${columnKey}:${direction}`),
      rowId: (r: Row) => r.id,
    });
    list.apply(reset(0, mkRows(0, 5), 5));
    press('ArrowUp');
    const selectedBefore = container.querySelectorAll('[aria-selected="true"]').length;

    press('Enter');
    press(' ');
    expect(sorts).toEqual(['id:ascending', 'id:descending']);
    expect(activations).toEqual([]);
    expect(selections).toEqual([]);
    expect(container.querySelectorAll('[aria-selected="true"]').length).toBe(selectedBefore);
    // The header row takes the keys the rows would: none of them reaches the list.
    for (const k of ['ArrowUp', 'PageDown', 'End', 'F2']) {
      expect(press(k).defaultPrevented).toBe(true);
      expect(list.list.selectedRank).toBe(0);
    }
    press('a', { ctrlKey: true });
    press('End', { ctrlKey: true });
    expect(list.list.selectedRank).toBe(0);
    expect(selections).toEqual([]);
    expect(focusedHeader()).not.toBeNull();
  });

  it('ArrowDown returns to the cursor row without touching the selection, then moves the rows', () => {
    const selections: unknown[] = [];
    const table = mount({ onSelectionChange: (ranks) => selections.push(ranks) });
    table.apply(reset(0, mkRows(0, 5), 5));
    press('ArrowUp');
    press('ArrowRight');

    press('ArrowDown');
    const named = document.getElementById(container.getAttribute('aria-activedescendant') ?? '');
    expect(named?.dataset.rowindex).toBe('0');
    expect(focusedHeader()).toBeNull();
    expect(headerCell(2).hasAttribute('data-active-cell')).toBe(false);
    expect(selections).toEqual([]);

    press('ArrowDown');
    expect(table.list.selectedRank).toBe(1);
    // The next entry resumes at the header last used.
    press('ArrowUp');
    press('ArrowUp');
    expect(focusedHeader()).toBe(headerCell(2));
  });

  it('keeps the header focused when a sort reorders rows and moves the cursor', () => {
    const rows = mkRows(0, 4);
    const table = mount({
      onSortChange: () => table.apply(reset(0, [...rows].reverse(), rows.length)),
      rowId: (r: Row) => r.id,
    });
    table.apply(reset(0, rows, rows.length));
    press('ArrowUp');
    press('Enter');
    // The cursor followed its row (id t0) to rank 3; the header still has the focus.
    expect(table.list.selectedRank).toBe(3);
    expect(focusedHeader()).toBe(headerCell(1));
  });

  it('keeps the header focused while the rows scroll', () => {
    const list = mount();
    container.style.height = '100px';
    list.apply(reset(0, mkRows(0, 100), 100));
    press('ArrowUp');

    for (const top of [1000, 0]) {
      container.scrollTop = top;
      container.dispatchEvent(new Event('scroll'));
      expect(focusedHeader()).toBe(headerCell(1));
    }
  });

  it('gives the rows focus back when the grid loses and regains it', () => {
    const table = mount();
    table.apply(reset(0, mkRows(0, 5), 5));
    container.focus();
    press('ArrowUp');
    expect(focusedHeader()).not.toBeNull();
    container.blur();
    expect(focusedHeader()).toBeNull();
    expect(container.hasAttribute('data-active-cell')).toBe(false);
    expect(headerRow().querySelector('[data-active-cell]')).toBeNull();
    container.focus();
    press('ArrowDown');
    expect(table.list.selectedRank).toBe(1);
  });

  it('leaves the keys alone while a table has no sortable column', () => {
    const table = mount({ columns: [{ cell: (r: Row) => r.id, header: 'ID', key: 'id' }] });
    table.apply(reset(0, mkRows(0, 3), 3));
    const event = press('ArrowUp');
    expect(focusedHeader()).toBeNull();
    expect(table.list.selectedRank).toBe(0);
    expect(event.defaultPrevented).toBe(true); // the list's own (clamped) move
  });

  it('is single-sort: sorting a second column resets the first back to none', () => {
    const calls: Array<[string, string]> = [];
    mount({ onSortChange: (columnKey, direction) => calls.push([columnKey, direction]) });

    headerCell(1).click(); // id → ascending
    headerCell(2).click(); // title → ascending, id resets
    expect(headerCell(1).getAttribute('aria-sort')).toBe('none');
    expect(headerCell(2).getAttribute('aria-sort')).toBe('ascending');
    expect(calls).toEqual([
      ['id', 'ascending'],
      ['title', 'ascending'],
    ]);
  });

  it('honors a controlled initial sort, and setSort updates aria-sort WITHOUT firing onSortChange', () => {
    const calls: Array<[string, string]> = [];
    const table = mount({
      onSortChange: (columnKey, direction) => calls.push([columnKey, direction]),
      sort: { columnKey: 'title', direction: 'descending' },
    });
    expect(headerCell(2).getAttribute('aria-sort')).toBe('descending');

    table.setSort({ columnKey: 'id', direction: 'ascending' });
    expect(headerCell(1).getAttribute('aria-sort')).toBe('ascending');
    expect(headerCell(2).getAttribute('aria-sort')).toBe('none');
    expect(calls).toEqual([]); // programmatic control is silent — no onSortChange echo
    expect(table.sort).toEqual({ columnKey: 'id', direction: 'ascending' });
  });
});

describe('Table — composes virtual-list for the body (not a re-implementation)', () => {
  it('renders the body rows through the composed virtual-list (role=row/gridcell exist)', () => {
    const table = mount();
    table.apply(reset(0, mkRows(0, 3), 3));

    const dataRow = container.querySelector<HTMLElement>('[data-rowindex="0"]');
    expect(dataRow).toBeTruthy();
    const cells = [...dataRow!.querySelectorAll('[role="gridcell"]')];
    expect(cells).toHaveLength(columns.length);
    expect(cells.map((c) => c.getAttribute('aria-colindex'))).toEqual(['1', '2', '3']);
  });

  it('header and body share the same column count', () => {
    const table = mount();
    table.apply(reset(0, mkRows(0, 2), 2));
    const headerCells = headerRow().querySelectorAll('[role="columnheader"]');
    const bodyCells = container
      .querySelector<HTMLElement>('[data-rowindex="0"]')!
      .querySelectorAll('[role="gridcell"]');
    expect(headerCells.length).toBe(columns.length);
    expect(bodyCells.length).toBe(headerCells.length);
  });

  it('sets --sb-virtual-list-columns on the container so header + body columns align', () => {
    mount({ gridTemplateColumns: '2fr 1fr 1fr' });
    expect(container.style.getPropertyValue('--sb-virtual-list-columns')).toBe('2fr 1fr 1fr');
  });

  it('lays out header and body rows as grids on --sb-virtual-list-columns with no stylesheet loaded', () => {
    const sheets = (): number => document.querySelectorAll('style, link[rel="stylesheet"]').length;
    // Browser mode's own page carries a `<style>`; the grid must add none.
    const harnessSheets = sheets();
    mount({ gridTemplateColumns: '2fr 1fr 1fr' }).apply(reset(0, mkRows(0, 2), 2));
    expect(sheets()).toBe(harnessSheets);
    const header = container.querySelector<HTMLElement>('[role="row"][aria-rowindex="1"]')!;
    const body = container.querySelector<HTMLElement>('[data-rowindex="0"]')!;
    for (const row of [header, body]) {
      const style = getComputedStyle(row);
      expect(style.display).toBe('grid');
      // The declaration as written; a computed value would be the resolved track widths.
      expect(row.style.gridTemplateColumns).toBe('var(--sb-virtual-list-columns, none)');
      expect(style.overflow).toBe('clip'); // a cell's long text never spills onto the next row
      for (const cell of row.querySelectorAll<HTMLElement>('.cell')) {
        expect(getComputedStyle(cell).maxHeight).toBe('100%');
        expect(getComputedStyle(cell).minWidth).toBe('0px');
        expect(getComputedStyle(cell).overflow).toBe('hidden');
      }
    }
  });
});

describe('Table — selection/keyboard are DELEGATED to virtual-list, not reinvented', () => {
  it('passes `multiselectable` to the virtual list', () => {
    mount({ multiselectable: false });
    expect(container.hasAttribute('aria-multiselectable')).toBe(false);
    current?.dispose();
    mount();
    expect(container.getAttribute('aria-multiselectable')).toBe('true');
  });

  it('surfaces virtual-list selection through Table: onSelectionChange fires + aria-selected set', () => {
    const selections: number[][] = [];
    const table = mount({ onSelectionChange: (ranks) => selections.push(ranks) });
    table.apply(reset(0, mkRows(0, 3), 3));

    // Drive selection through the delegated virtual-list handle (pass-through, not reinvented).
    table.list.toggleSelection(1);
    expect(selections).toContainEqual([1]);
    const row = container.querySelector<HTMLElement>('[data-rowindex="1"]');
    expect(row?.getAttribute('aria-selected')).toBe('true');
  });
});

describe('Table — a mouse press opens its row only on release over it', () => {
  it('opens nothing when the mouse is released off the row', async () => {
    const activates: number[] = [];
    const table = mount({ onRowActivate: (rank) => activates.push(rank) });
    table.apply(reset(0, mkRows(0, 3), 3));
    const row = (rank: number): Element => container.querySelector(`[data-rowindex="${rank}"]`)!;

    await userEvent.dragAndDrop(row(0), row(2));
    // The drag selected text. On macOS, WebKit makes a press that is held on selected text for a moment, as on a
    // slow machine, a drag of that text, and sends no `pointerdown` for the click after it (#614).
    getSelection()!.removeAllRanges();
    await userEvent.dragAndDrop(row(1), headerRow());
    expect(activates).toEqual([]);
    expect(table.list.selectedRank).toBe(0);
    await userEvent.click(row(2));
    expect(activates).toEqual([2]);
  });

  it('opens the row of the first click after selected text was dragged', async () => {
    const activates: number[] = [];
    const table = mount({ onRowActivate: (rank) => activates.push(rank) });
    table.apply(reset(0, mkRows(0, 3), 3));
    const row = (rank: number): Element => container.querySelector(`[data-rowindex="${rank}"]`)!;

    await userEvent.dragAndDrop(row(0), row(2));
    // WebKit on macOS drags selected text only when the press on it is held, so this blocks the page during it.
    const hold = (): void => {
      const end = performance.now() + 400;
      while (performance.now() < end);
    };
    addEventListener('pointerdown', hold, { capture: true, once: true });
    await userEvent.dragAndDrop(row(1), headerRow());
    removeEventListener('pointerdown', hold, { capture: true });
    expect(activates).toEqual([]);
    await userEvent.click(row(2));
    expect(activates).toEqual([2]);
  });
});
