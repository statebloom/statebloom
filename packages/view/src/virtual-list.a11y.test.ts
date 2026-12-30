// a11y coverage for the grid's ARIA semantics:
//  1. `aria-multiselectable` advertises the real multi-selection mode.
//  2. `aria-colcount`/`aria-colindex` give cells real column identity.
//  3. A labeled `role="columnheader"` row.
//  4. The live-region announcer is injectable (`announce`), not hardcoded English.
// Moving between cells is covered in `virtual-list.keyboard.test.ts`, and controls inside cells in
// `virtual-list.cell-controls.test.ts`.
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { type VirtualListColumn, type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
  title: string;
}

const columns: VirtualListColumn<Row>[] = [
  { key: 'id', cell: (r) => r.id },
  { key: 'title', cell: (r) => r.title },
  { key: 'status', cell: () => 'todo' },
];

const ROW_H = 20;
let container: HTMLElement;
// Undisposed instances leave their per-row effects and container listeners live for the rest of
// the file; disposing in afterEach keeps each test's VirtualList fully torn down.
let currentList: VirtualList<Row> | undefined;

function mount(opts: Partial<Parameters<typeof createVirtualList<Row>>[0]> = {}) {
  container = document.createElement('div');
  document.body.append(container);
  currentList = createVirtualList<Row>({
    container,
    rowHeight: ROW_H,
    columns,
    viewportHeight: 100,
    overscan: 2,
    multiselectable: true,
    ...opts,
  });
  return currentList;
}

function mkRows(start: number, n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({ id: `t${start + i}`, title: `Task ${start + i}` }));
}

const reset = (start: number, rows: Row[], count: number): ProjectionDelta<Row> => ({
  kind: 'reset',
  result: { rows, start, count },
});

/**
 * The DOM id of the row host at `rank`. Row ids are namespaced per list instance
 * (`sb-virtual-list-<n>-row-<pos>`), and `virtual-list.ts` documents that scheme as internal with
 * `data-rowindex` as the stable selector — so assertions resolve the id through the DOM instead of
 * pinning a literal.
 */
const rowIdAt = (rank: number): string => {
  const el = container.querySelector<HTMLElement>(`[data-rowindex="${rank}"]`);
  if (!el) throw new Error(`no row host at rank ${rank}`);
  return el.id;
};

afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  container?.remove();
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
});

describe('VirtualList — grid name (#399)', () => {
  it('names the grid from `label` and gives the container its own name back on destroy', () => {
    const list = mount({ label: 'Tasks' });
    expect(container.getAttribute('aria-label')).toBe('Tasks');
    list.dispose();
    currentList = undefined;
    expect(container.hasAttribute('aria-label')).toBe(false);
  });

  it('leaves a name the caller set alone without `label`', () => {
    const list = mount();
    container.setAttribute('aria-label', 'Set by the caller');
    list.dispose();
    currentList = undefined;
    expect(container.getAttribute('aria-label')).toBe('Set by the caller');
  });
});

describe('VirtualList — ARIA grid multiselect + column identity', () => {
  it('advertises aria-multiselectable so screen readers announce the mode', () => {
    const list = mount();
    expect(container.getAttribute('aria-multiselectable')).toBe('true');
    list.apply(reset(0, mkRows(0, 3), 3));
    expect(container.getAttribute('aria-multiselectable')).toBe('true');
  });

  it('sets aria-colcount from the column definitions', () => {
    mount();
    expect(container.getAttribute('aria-colcount')).toBe(String(columns.length));
  });

  it('sets 1-based aria-colindex on every gridcell, matching column order', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 2), 2));
    const row = container.querySelector('[data-rowindex="0"]') as HTMLElement;
    const cells = [...row.querySelectorAll('[role="gridcell"]')];
    expect(cells).toHaveLength(3);
    expect(cells.map((c) => c.getAttribute('aria-colindex'))).toEqual(['1', '2', '3']);
  });

  it('keeps aria-colindex correct on the inline-edit branch (editing cell replaces the read cell)', () => {
    const editableColumns: VirtualListColumn<Row>[] = [
      { key: 'id', cell: (r) => r.id },
      {
        key: 'status',
        cell: () => 'todo',
        edit: { value: () => 'todo', options: [{ value: 'todo', label: 'Todo' }] },
      },
    ];
    const list = mount({ columns: editableColumns });
    list.apply(reset(0, mkRows(0, 1), 1));
    list.beginEdit();
    const row = container.querySelector('[data-rowindex="0"]') as HTMLElement;
    const editingCell = row.querySelector('.cell.status.editing');
    expect(editingCell?.getAttribute('aria-colindex')).toBe('2');
  });
});

describe('VirtualList — aria-activedescendant never names a missing row', () => {
  /** The attribute, after checking that the id it holds is a row of this grid. */
  const reference = (): string | null => {
    const id = container.getAttribute('aria-activedescendant');
    if (id !== null) expect(container.querySelector(`#${id}`), id).not.toBeNull();
    return id;
  };

  const scrollTo = (top: number): void => {
    container.scrollTop = top;
    container.dispatchEvent(new Event('scroll'));
  };

  function mountScrollable() {
    const list = mount();
    container.style.height = '100px';
    return list;
  }

  it('drops the reference while the cursor row is scrolled out, and restores it', () => {
    const list = mountScrollable();
    list.apply(reset(0, mkRows(0, 100), 100));
    list.selectIndex(2);
    expect(reference()).toBe(rowIdAt(2));

    scrollTo(1000);
    expect(reference()).toBeNull();

    scrollTo(0);
    expect(reference()).toBe(rowIdAt(2));
  });

  it('names a cursor row the data window does not hold only once it arrives', () => {
    const list = mountScrollable();
    list.apply(reset(0, mkRows(0, 10), 100));
    list.selectIndex(0);
    list.selectIndex(50);
    expect(reference()).toBeNull();

    list.apply({ kind: 'window', start: 45, rows: mkRows(45, 12) });
    expect(reference()).toBe(rowIdAt(50));
  });

  it('drops the reference when the result empties', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 3), 3));
    list.selectIndex(1);
    list.apply(reset(0, [], 0));
    expect(reference()).toBeNull();
  });
});

describe('VirtualList — text spacing (WCAG 1.4.12)', () => {
  it('keeps a cell to one line and marks what does not fit with an ellipsis', () => {
    const spacing = document.createElement('style');
    spacing.textContent = `* { line-height: 1.5 !important; letter-spacing: 0.12em !important;
      word-spacing: 0.16em !important; }`;
    document.head.append(spacing);
    try {
      const list = mount({
        columns: [{ key: 'title', header: 'A long column header here', cell: (r) => r.title }],
        rowHeight: 36,
      });
      container.style.width = '120px';
      container.style.fontSize = '14px';
      list.apply(reset(0, [{ id: 'a', title: 'several words that cannot fit this cell' }], 1));
      const cells = container.querySelectorAll<HTMLElement>(
        '[role="columnheader"], [role="gridcell"]'
      );
      expect(cells).toHaveLength(2);
      for (const cell of cells) {
        expect(cell.scrollHeight, cell.textContent!).toBeLessThanOrEqual(cell.clientHeight);
        expect(cell.scrollWidth).toBeGreaterThan(cell.clientWidth);
        expect(getComputedStyle(cell).textOverflow).toBe('ellipsis');
      }
    } finally {
      spacing.remove();
    }
  });
});

describe('VirtualList — focus is on a row until a key moves it to a cell', () => {
  it('names activedescendant by row, not by cell', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 3), 3));
    list.selectIndex(2);
    const cursorRow = container.querySelector('[data-rowindex="2"]') as HTMLElement;
    expect(container.getAttribute('aria-activedescendant')).toBe(cursorRow.id);
    expect(cursorRow.id).not.toBe('');
    expect(cursorRow.querySelector('[id]')).toBeNull(); // no nested id — no per-cell focus target
    for (const cell of cursorRow.querySelectorAll('[role="gridcell"]')) {
      expect(cell.hasAttribute('tabindex')).toBe(false); // cells are never independently focusable
    }
  });
});

// VoiceOver reads nothing of an active row that has no name (#457).
describe('VirtualList — the row that has focus is named by its content', () => {
  const press = (key: string): void =>
    void container.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
  const named = (): string[] =>
    [...container.querySelectorAll<HTMLElement>('[role="row"][aria-labelledby]')].map(
      (row) => row.dataset.rowindex!
    );

  it('moves the name with the cursor, and drops it while a cell is active', () => {
    mount().apply(reset(0, mkRows(0, 20), 20));
    expect(named()).toEqual([]);
    container.focus();
    expect(named()).toEqual(['0']);
    press('ArrowDown');
    expect(named()).toEqual(['1']);
    const row = page.getByRole('row', { exact: true, name: 't1 Task 1 todo' }).query();
    expect(row?.id).toBe(container.getAttribute('aria-activedescendant'));
    press('ArrowRight');
    expect(named()).toEqual([]);
    press('ArrowLeft');
    expect(named()).toEqual(['1']);
  });

  it('gives no stale name to a host another row takes', () => {
    mount().apply(reset(0, mkRows(0, 200), 200));
    container.style.height = '100px';
    container.focus();
    container.scrollTop = ROW_H * 100;
    container.dispatchEvent(new Event('scroll'));
    expect(named()).toEqual([]);
    container.scrollTop = 0;
    container.dispatchEvent(new Event('scroll'));
    expect(named()).toEqual(['0']);
  });

  it('keeps a name the host gives through rowAttrs', () => {
    mount({
      rowAttrs: (row) => ({ 'aria-label': `Label ${row.id}` }),
    }).apply(reset(0, mkRows(0, 5), 5));
    container.focus();
    expect(page.getByRole('row', { exact: true, name: 'Label t0' }).query()).not.toBeNull();
    currentList?.dispose();
    container.remove();
    mount({ rowAttrs: () => ({ 'aria-labelledby': 'elsewhere' }) }).apply(
      reset(0, mkRows(0, 5), 5)
    );
    container.focus();
    press('ArrowDown');
    for (const row of container.querySelectorAll('[data-rowindex]')) {
      expect(row.getAttribute('aria-labelledby')).toBe('elsewhere');
    }
  });
});

describe('VirtualList — labeled columnheader row', () => {
  it('renders a role="row" header of role="columnheader" cells above the data rows, aria-rowindex 1', () => {
    const labeled: VirtualListColumn<Row>[] = [
      { key: 'id', header: 'ID', cell: (r) => r.id },
      { key: 'title', header: 'Title', cell: (r) => r.title },
      { key: 'status', cell: () => 'todo' }, // no header label — structural cell still renders
    ];
    const list = mount({ columns: labeled });
    list.apply(reset(0, mkRows(0, 2), 2));

    const rows = [...container.querySelectorAll('[role="row"]')];
    const header = rows[0] as HTMLElement;
    expect(header).toBeTruthy();
    expect(header.getAttribute('aria-rowindex')).toBe('1');
    // Not a pooled data-row host — the click/selection seam must never target it.
    expect(header.hasAttribute('data-rowindex')).toBe(false);

    const headerCells = [...header.querySelectorAll('[role="columnheader"]')];
    expect(headerCells).toHaveLength(3);
    expect(headerCells.map((c) => c.getAttribute('aria-colindex'))).toEqual(['1', '2', '3']);
    expect(headerCells.map((c) => c.textContent)).toEqual(['ID', 'Title', '']);

    // The header doesn't displace data rows: first data row is still translateY(0) and its own
    // aria-rowindex picks up right after the header's.
    const firstData = container.querySelector('[data-rowindex="0"]') as HTMLElement;
    expect(firstData.style.transform).toBe('translateY(0px)');
    expect(firstData.getAttribute('aria-rowindex')).toBe('2');
  });

  it('the header row structure is unconditional — present even with no header labels configured', () => {
    const list = mount(); // `columns` here carry no `header` field at all
    list.apply(reset(0, mkRows(0, 1), 1));
    const header = container.querySelectorAll('[role="row"]')[0] as HTMLElement;
    expect([...header.querySelectorAll('[role="columnheader"]')]).toHaveLength(columns.length);
  });
});

describe('VirtualList — injectable announcer', () => {
  it('defaults to the English "Row N of M" string when no announce formatter is supplied', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 5), 5));
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const live = document.querySelector('[aria-live="polite"]');
    expect(live?.textContent).toBe('Row 2 of 5');
  });

  it('uses a host-supplied announce formatter instead of the hardcoded English string', () => {
    const calls: Array<[number, number]> = [];
    const list = mount({
      announce: (rank, count) => {
        calls.push([rank, count]);
        return `Fila ${rank + 1} de ${count}`;
      },
    });
    list.apply(reset(0, mkRows(0, 5), 5));
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const live = document.querySelector('[aria-live="polite"]');
    expect(live?.textContent).toBe('Fila 2 de 5');
    expect(calls).toContainEqual([1, 5]);
  });
});

describe('VirtualList — pool hosts shed identity when hidden by a window shrink', () => {
  it('never leaves two elements sharing the same row-N id after the window shrinks', () => {
    const list = mount();
    // Fill 8 pool hosts (positions 0-7) so the pool has room to leave stale hosts behind.
    list.apply(reset(0, mkRows(0, 8), 8));
    // Put the roving cursor on rank 5 while it's still part of the wide window.
    list.selectIndex(5);
    expect(container.getAttribute('aria-activedescendant')).toBe(rowIdAt(5));

    // Window shrinks to 3 rows starting at the same rank the cursor already sits on. Pool hosts
    // 0-2 are reused for the new visible positions 5-7; pool hosts 3-7, which carried the ids for
    // ranks 3-7 while visible, are hidden. A hidden host must shed its `id`/`data-rowindex`, or
    // hosts 5-7 would keep the ids for ranks 5-7 and duplicate the ids just assigned to hosts 0-2.
    list.apply({ kind: 'window', start: 5, rows: mkRows(5, 3) });

    // Selects on `data-rowindex`, not on an id prefix: the id scheme is internal, and a prefix
    // selector that matched nothing would pass vacuously.
    const rowIds = [...container.querySelectorAll<HTMLElement>('[data-rowindex]')].map(
      (el) => el.id
    );
    expect(rowIds.length).toBeGreaterThan(0);
    expect(new Set(rowIds).size).toBe(rowIds.length); // no id shared by two hosts

    // aria-activedescendant must resolve to the visible cursor host, never a stale hidden one.
    const activedescendant = container.getAttribute('aria-activedescendant');
    expect(activedescendant).toBe(rowIdAt(5));
    const target = container.querySelector(`#${activedescendant}`) as HTMLElement | null;
    expect(target).toBeTruthy();
    expect(target?.style.display).not.toBe('none');
  });
});

describe('VirtualList — aria-rowcount counts the header row', () => {
  it('aria-rowcount covers the header: the largest aria-rowindex does not exceed it', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 3), 3));
    const indexes = [...container.querySelectorAll('[role="row"]')].map((r) =>
      Number(r.getAttribute('aria-rowindex'))
    );
    const rowcount = Number(container.getAttribute('aria-rowcount'));
    //
    expect(rowcount).toBe(4);
    //
    expect(Math.max(...indexes)).toBeLessThanOrEqual(rowcount);
    expect(Math.max(...indexes)).toBe(rowcount);

    list.apply({ kind: 'count', count: 7 });
    //
    expect(container.getAttribute('aria-rowcount')).toBe('8');
  });

  it('an empty result reports aria-rowcount 1 (the header row)', () => {
    const list = mount();
    list.apply(reset(0, [], 0));
    expect(container.getAttribute('aria-rowcount')).toBe('1');
  });
});
