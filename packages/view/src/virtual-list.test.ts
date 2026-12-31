import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { type VirtualListColumn, type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
  title: string;
}

const columns: VirtualListColumn<Row>[] = [
  { key: 'id', cell: (r) => r.id },
  { key: 'title', cell: (r) => r.title },
];

const ROW_H = 20;
let container: HTMLElement;
// Undisposed instances leave their per-row effects and container listeners live for the rest of
// the file; disposing in afterEach (even when a test already calls dispose() itself)
// guards against a test throwing before reaching its own cleanup.
let currentList: VirtualList<Row> | undefined;

function mount(viewportHeight = 100) {
  container = document.createElement('div');
  document.body.append(container);
  currentList = createVirtualList<Row>({
    container,
    rowHeight: ROW_H,
    columns,
    viewportHeight,
    overscan: 2,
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

/** The ranks of the rows shown, in the order of the DOM. */
const shownRanks = (): number[] =>
  [...container.querySelectorAll<HTMLElement>('[data-rowindex]')].map((row) =>
    Number(row.dataset.rowindex)
  );

afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  container?.remove();
  // The announcer mounts as a sibling of the grid, so removing the container leaves it
  // behind; clear any stray live regions so they don't accumulate across tests.
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
});

describe('VirtualList — ARIA grid + virtualization', () => {
  it('mounts the aria-live announcer outside the grid so an empty grid has no unallowed child', () => {
    const list = mount();
    // An empty grid: no rows yet. The announcer must not be an owned child of role="grid", or axe's
    // aria-required-children flags it as an unallowed child of the rowless grid (a violation that
    // fires before aria-busy is even considered). It lives as a sibling and still announces.
    expect(container.querySelector('[aria-live="polite"]')).toBeNull();
    const live = document.querySelector('[aria-live="polite"]');
    expect(live).not.toBeNull();
    expect(live?.parentElement).not.toBe(container);

    list.apply(reset(0, mkRows(0, 4), 4));
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(live?.textContent).toBe('Row 2 of 4'); // still wired up from outside the grid

    list.dispose();
    expect(document.querySelector('[aria-live="polite"]')).toBeNull(); // sibling cleaned up
  });

  it('shows no row past the end when the count falls below the loaded rows', () => {
    const list = mount();
    list.apply(reset(2, mkRows(2, 5), 10));
    list.apply({ kind: 'count', count: 4 });
    expect(shownRanks()).toEqual([2, 3]);
    expect(container.getAttribute('aria-rowcount')).toBe('5');
    list.apply({ kind: 'patch', changes: [{ pos: 2, row: null }], count: 3 });
    expect(shownRanks()).toEqual([]);
    list.apply({ kind: 'count', count: 1 });
    expect(shownRanks()).toEqual([]);
    // The rows are still loaded, so they show again with a higher count, as after one delta for both.
    list.apply({ kind: 'count', count: 10 });
    expect(shownRanks()).toEqual([3, 4, 5, 6]);
  });

  it('renders the window as an ARIA grid sized to the full result set', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 6), 10_000));

    expect(container.getAttribute('role')).toBe('grid');
    expect(container.getAttribute('aria-rowcount')).toBe('10001');
    // Spacer encodes the full virtual height; only the window is in the DOM.
    const spacer = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(spacer.style.height).toBe(`${10_000 * ROW_H}px`);

    const visibleRows = [...container.querySelectorAll('[data-rowindex]')].filter(
      (el) => (el as HTMLElement).style.display !== 'none'
    );
    expect(visibleRows).toHaveLength(6); // window only, not 10k
  });

  it('positions rows by transform and sets aria-rowindex', () => {
    const list = mount();
    list.apply(reset(3, mkRows(3, 4), 100));
    const first = container.querySelector('[data-rowindex="3"]') as HTMLElement;
    expect(first).toBeTruthy();
    expect(first.style.transform).toBe(`translateY(${3 * ROW_H}px)`);
    expect(first.getAttribute('aria-rowindex')).toBe('5'); // 1-based, offset by 1 for the header row
    expect(first.querySelector('.cell.title')?.textContent).toBe('Task 3');
  });

  it('recycles the pool: a window delta reuses the same host elements', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 5), 100));
    const hostsBefore = container.querySelectorAll('[data-rowindex]').length;
    list.apply({ kind: 'window', start: 50, rows: mkRows(50, 5) });
    const hostsAfter = container.querySelectorAll('[data-rowindex]').length;
    expect(hostsAfter).toBe(hostsBefore); // pool reused, not regrown
    expect(
      container.querySelector('[data-rowindex="50"]')?.querySelector('.cell.id')?.textContent
    ).toBe('t50');
  });

  it('applies a fine-grained patch to a single row', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 4), 4));
    const before = container
      .querySelector('[data-rowindex="1"]')
      ?.querySelector('.cell.title')?.textContent;
    expect(before).toBe('Task 1');

    list.apply({
      kind: 'patch',
      count: 4,
      changes: [{ pos: 1, row: { id: 't1', title: 'EDITED' } }],
    });
    expect(
      container.querySelector('[data-rowindex="1"]')?.querySelector('.cell.title')?.textContent
    ).toBe('EDITED');
    // Neighbour untouched.
    expect(
      container.querySelector('[data-rowindex="0"]')?.querySelector('.cell.title')?.textContent
    ).toBe('Task 0');
  });

  it('a count delta updates the virtual height and aria-rowcount', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 3), 3));
    list.apply({ kind: 'count', count: 500 });
    expect(container.getAttribute('aria-rowcount')).toBe('501');
    const spacer = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(spacer.style.height).toBe(`${500 * ROW_H}px`);
  });
});

describe('VirtualList — keyboard-first selection', () => {
  it('ArrowDown/Up move selection and update ARIA + live region', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 10), 10));

    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(list.selectedRank).toBe(2);
    // The row-id scheme is internal; resolve it via `data-rowindex` rather than pinning the
    // literal.
    expect(container.getAttribute('aria-activedescendant')).toBe(
      container.querySelector<HTMLElement>('[data-rowindex="2"]')?.id
    );
    expect(container.querySelector('[data-rowindex="2"]')?.getAttribute('aria-selected')).toBe(
      'true'
    );
    expect(container.querySelector('[data-rowindex="0"]')?.getAttribute('aria-selected')).toBe(
      'false'
    );

    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(list.selectedRank).toBe(1);

    // The announcer is a sibling of the grid, not a child, so query the document.
    const live = document.querySelector('[aria-live="polite"]');
    expect(live?.textContent).toBe('Row 2 of 10');
  });

  it('Home/End clamp to the bounds of the full result set', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 10), 10));
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(list.selectedRank).toBe(9);
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(list.selectedRank).toBe(0);
  });
});

describe('VirtualList — activation vs roving selection', () => {
  it('ArrowDown moves the roving selection and fires onCursorChange, not onRowActivate', () => {
    const selects: Array<[number, Row | null]> = [];
    const activates: Array<[number, Row | null]> = [];
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      onCursorChange: (rank, row) => selects.push([rank, row]),
      onRowActivate: (rank, row) => activates.push([rank, row]),
    });
    list.apply(reset(0, mkRows(0, 10), 10));

    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));

    expect(list.selectedRank).toBe(1);
    expect(selects.at(-1)).toEqual([1, { id: 't1', title: 'Task 1' }]);
    expect(activates).toHaveLength(0); // roving is not activation
  });

  it('Enter activates the selected row, passing its row data', () => {
    const activates: Array<[number, Row | null]> = [];
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      onRowActivate: (rank, row) => activates.push([rank, row]),
    });
    list.apply(reset(0, mkRows(0, 10), 10));
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));

    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(activates).toEqual([[1, { id: 't1', title: 'Task 1' }]]);
  });

  it('a pointer tap selects and activates the tapped row (touch select-to-open)', () => {
    const selects: Array<[number, Row | null]> = [];
    const activates: Array<[number, Row | null]> = [];
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      onCursorChange: (rank, row) => selects.push([rank, row]),
      onRowActivate: (rank, row) => activates.push([rank, row]),
    });
    list.apply(reset(0, mkRows(0, 10), 10));

    // Click the third row; the realistic pointer target is the row host.
    const row = container.querySelector(`[data-rowindex="2"]`);
    for (const type of ['pointerdown', 'pointerup']) {
      row?.dispatchEvent(new PointerEvent(type, { bubbles: true }));
    }

    expect(list.selectedRank).toBe(2);
    expect(selects.at(-1)).toEqual([2, { id: 't2', title: 'Task 2' }]);
    expect(activates).toEqual([[2, { id: 't2', title: 'Task 2' }]]);
  });

  it('a touch tap selects and activates the tapped row on pointerup', () => {
    const selects: Array<[number, Row | null]> = [];
    const activates: Array<[number, Row | null]> = [];
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      onCursorChange: (rank, row) => selects.push([rank, row]),
      onRowActivate: (rank, row) => activates.push([rank, row]),
    });
    currentList = list;
    list.apply(reset(0, mkRows(0, 10), 10));
    const touch: PointerEventInit = {
      clientY: ROW_H + 2 * ROW_H + 1,
      bubbles: true,
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
    };
    const host = container.querySelector(`[data-rowindex="2"]`);

    host?.dispatchEvent(new PointerEvent('pointerdown', touch));
    // The contact may still become a pan: nothing is selected or opened yet.
    expect(list.selectedRank).toBe(0);
    expect(activates).toEqual([]);
    host?.dispatchEvent(new PointerEvent('pointerup', touch));

    expect(list.selectedRank).toBe(2);
    expect(selects.at(-1)).toEqual([2, { id: 't2', title: 'Task 2' }]);
    expect(activates).toEqual([[2, { id: 't2', title: 'Task 2' }]]);
  });
});

describe('VirtualList — window requests', () => {
  it('emits onWindowChange when selection scrolls past the viewport', () => {
    const windows: Array<[number, number]> = [];
    container = document.createElement('div');
    container.style.height = '100px';
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      onWindowChange: (s, e) => windows.push([s, e]),
    });
    list.apply(reset(0, mkRows(0, 10), 10_000));
    list.selectIndex(400);
    expect(windows.length).toBeGreaterThan(0);
    const last = windows.at(-1);
    expect(last?.[0]).toBeGreaterThan(0); // window advanced away from the top
  });

  it('a row that lands after a cursor move on a one-row result is loaded and rendered, and the cursor keeps its row', () => {
    // The host holds the last requested window and re-answers it whenever its result changes, the
    // way the store worker re-projects a subscription: a reset when the window's row count changed,
    // else a patch of the positions that changed (kernel `diffWindows`).
    const created: Row = { id: 'created', title: 'Created task' };
    const synced: Row = { id: 'synced', title: 'Synced task' };
    let result: Row[] = [created];
    let requested = { start: 0, end: 50 };
    let held: Row[] = [];
    const publish = (): void => {
      const rows = result.slice(requested.start, requested.end);
      if (rows.length !== held.length) {
        list.apply(reset(requested.start, rows, result.length));
      } else {
        const changes = rows
          .map((row, i) => ({ pos: requested.start + i, row }))
          .filter(({ row }, i) => row !== held[i]);
        list.apply({ kind: 'patch', changes, count: result.length });
      }
      held = rows;
    };
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      rowId: (row) => row.id,
      rowTestId: () => 'row',
      onWindowChange: (start, end) => {
        requested = { start, end };
        publish();
      },
    });
    currentList = list;
    publish();
    // The cursor moves while the result holds one row (the e2e specs' Ctrl+click on the task they
    // just created, before the synced rows have landed).
    list.selectIndex(0);
    // A synced row that sorts first lands.
    result = [synced, created];
    publish();

    const visible = [...container.querySelectorAll<HTMLElement>('[data-testid="row"]')].filter(
      (el) => el.style.display !== 'none'
    );
    expect(visible.map((el) => el.textContent)).toEqual([
      expect.stringContaining('Synced task'),
      expect.stringContaining('Created task'),
    ]);
    expect(list.selectedRank).toBe(1);
    expect(visible[1]?.hasAttribute('data-cursor')).toBe(true);
  });
});

describe('VirtualList — rowTestId seam', () => {
  it('sets data-testid on row host when rowTestId option is provided', () => {
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      rowTestId: () => 'task.row',
    });
    list.apply(reset(0, mkRows(0, 3), 3));

    const visibleRows = [...container.querySelectorAll('[data-rowindex]')].filter(
      (el) => (el as HTMLElement).style.display !== 'none'
    );
    expect(visibleRows).toHaveLength(3);
    for (const row of visibleRows) {
      expect((row as HTMLElement).dataset.testid).toBe('task.row');
    }
  });

  it('does not set data-testid when rowTestId returns undefined', () => {
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      rowTestId: () => undefined,
    });
    list.apply(reset(0, mkRows(0, 3), 3));

    const visibleRows = [...container.querySelectorAll('[data-rowindex]')].filter(
      (el) => (el as HTMLElement).style.display !== 'none'
    );
    for (const row of visibleRows) {
      expect((row as HTMLElement).dataset.testid).toBeUndefined();
    }
  });

  it('does not set data-testid when rowTestId option is omitted', () => {
    const list = mount(); // uses helper without rowTestId
    list.apply(reset(0, mkRows(0, 3), 3));

    const visibleRows = [...container.querySelectorAll('[data-rowindex]')].filter(
      (el) => (el as HTMLElement).style.display !== 'none'
    );
    for (const row of visibleRows) {
      expect((row as HTMLElement).dataset.testid).toBeUndefined();
    }
  });
});

describe('VirtualList — rowAttrs seam', () => {
  const visible = () =>
    [...container.querySelectorAll('[data-rowindex]')].filter(
      (el) => (el as HTMLElement).style.display !== 'none'
    ) as HTMLElement[];

  it('sets caller-derived data attributes on each visible row host', () => {
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      rowAttrs: (row) => ({ 'data-task-id': row.id, 'data-task-title': row.title }),
    });
    list.apply(reset(0, mkRows(0, 3), 3));

    const rows = visible();
    expect(rows).toHaveLength(3);
    expect(rows[0]?.getAttribute('data-task-id')).toBe('t0');
    expect(rows[0]?.getAttribute('data-task-title')).toBe('Task 0');
    expect(rows[2]?.getAttribute('data-task-id')).toBe('t2');
    expect(rows[2]?.getAttribute('data-task-title')).toBe('Task 2');
  });

  it('omits an attribute whose derived value is undefined', () => {
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      rowAttrs: (row) => ({ 'data-task-id': row.id, 'data-task-title': undefined }),
    });
    list.apply(reset(0, mkRows(0, 2), 2));

    const rows = visible();
    expect(rows[0]?.getAttribute('data-task-id')).toBe('t0');
    expect(rows[0]?.hasAttribute('data-task-title')).toBe(false);
  });

  it('clears stale attributes when a pooled host is reused for a different row', () => {
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      // First key set differs from the second so a reused host must drop the stale attr.
      rowAttrs: (row) =>
        row.id === 't0' ? { 'data-only-first': 'yes' } : { 'data-task-id': row.id },
    });
    list.apply(reset(0, [{ id: 't0', title: 'Task 0' }], 1));
    expect(visible()[0]?.getAttribute('data-only-first')).toBe('yes');

    list.apply(reset(0, [{ id: 't9', title: 'Task 9' }], 1));
    const row = visible()[0];
    expect(row?.hasAttribute('data-only-first')).toBe(false);
    expect(row?.getAttribute('data-task-id')).toBe('t9');
  });

  it('refuses an attribute that would run as script', () => {
    container = document.createElement('div');
    document.body.append(container);
    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
      rowAttrs: (row) => ({ onclick: row.title }),
    });
    expect(() => list.apply(reset(0, mkRows(0, 1), 1))).toThrow('[SB209]');
    expect(container.querySelector('[onclick]')).toBeNull();
  });

  it('does not set extra attributes when rowAttrs is omitted', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 3), 3));
    for (const row of visible()) {
      expect(row.getAttributeNames().some((n) => n.startsWith('data-task'))).toBe(false);
    }
  });
});

describe('VirtualList — dispose() restores the caller-owned container', () => {
  it('mount -> destroy restores the container to its pre-mount attribute/style state', () => {
    container = document.createElement('div');
    document.body.append(container);
    // A caller-managed sibling sharing the container (e.g. a header) must survive dispose().
    const header = document.createElement('div');
    header.className = 'caller-header';
    container.append(header);
    container.style.overflow = 'hidden'; // pre-existing style the widget must not clobber permanently

    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
    });
    currentList = list;
    list.apply(reset(0, mkRows(0, 4), 4));
    expect(container.getAttribute('role')).toBe('grid');
    expect(container.style.overflow).toBe('auto');

    list.dispose();

    expect(container.hasAttribute('role')).toBe(false);
    expect(container.hasAttribute('aria-multiselectable')).toBe(false);
    expect(container.hasAttribute('aria-colcount')).toBe(false);
    expect(container.hasAttribute('aria-rowcount')).toBe(false);
    expect(container.hasAttribute('aria-activedescendant')).toBe(false);
    expect(container.hasAttribute('tabindex')).toBe(false);
    expect(container.style.position).toBe('');
    expect(container.style.overflow).toBe('hidden'); // restored to the pre-mount value
    expect([...container.children]).toEqual([header]); // caller's sibling survives
  });

  it('restores previously-present attributes/styles rather than clearing them', () => {
    container = document.createElement('div');
    document.body.append(container);
    container.setAttribute('role', 'region');
    container.setAttribute('tabindex', '-1');
    container.style.position = 'sticky';

    const list = createVirtualList<Row>({
      container,
      rowHeight: ROW_H,
      columns,
      viewportHeight: 100,
      overscan: 2,
    });
    currentList = list;
    list.dispose();

    expect(container.getAttribute('role')).toBe('region');
    expect(container.getAttribute('tabindex')).toBe('-1');
    expect(container.style.position).toBe('sticky');
  });
});
