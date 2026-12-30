// Dedicated a11y + behaviour coverage for the owned grid's inline cell-editing primitive.
// An editable column exposes an `edit` config; F2 swaps the focused row's editable cell for a
// keyboard-operable <select>; Enter/blur commit (firing onEditCommit), Escape cancels, and focus
// returns to the grid so roving navigation continues, unless the blur moved focus to another
// element (covered in `virtual-list.browser.test.ts`). `change` alone is
// provisional: a closed, focused <select> fires `change` per arrow keystroke on
// Windows/Linux, so it must never close the editor on its own.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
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
        { value: 'in_progress', label: 'In progress' },
        { value: 'completed', label: 'Completed' },
      ],
    },
  },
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
    ...opts,
  });
  return currentList;
}

function mkRows(start: number, n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `t${start + i}`,
    title: `Task ${start + i}`,
    status: 'todo',
  }));
}

const reset = (start: number, rows: Row[], count: number): ProjectionDelta<Row> => ({
  kind: 'reset',
  result: { rows, start, count },
});

const patch = (
  changes: Array<{ pos: number; row: Row | null }>,
  count: number
): ProjectionDelta<Row> => ({ kind: 'patch', changes, count });

const key = (k: string): void => {
  container.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
};

const editorOf = (rank: number): HTMLSelectElement | null =>
  container.querySelector(`[data-rowindex="${rank}"] select.cell-editor`);

afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  container?.remove();
});

describe('VirtualList — inline cell editing (a11y)', () => {
  it('marks editable gridcells with aria-readonly="false" and leaves read-only cells untouched', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 3), 3));
    const statusCell = container.querySelector('[data-rowindex="0"] .cell.status') as HTMLElement;
    const titleCell = container.querySelector('[data-rowindex="0"] .cell.title') as HTMLElement;
    expect(statusCell.getAttribute('role')).toBe('gridcell');
    expect(statusCell.getAttribute('aria-readonly')).toBe('false');
    expect(titleCell.getAttribute('aria-readonly')).toBeNull();
  });

  it('F2 begins editing the focused row, rendering a focused <select> editor', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 3), 3));
    key('ArrowDown'); // focus row 1
    key('F2');

    expect(list.editing).toEqual({ rank: 1, columnKey: 'status' });
    const editor = editorOf(1);
    expect(editor).toBeTruthy();
    expect(editor?.tagName).toBe('SELECT');
    expect(document.activeElement).toBe(editor); // keyboard activation lands focus on the editor
    expect(editor?.value).toBe('todo'); // seeded from the row's current value
  });

  it('a bare change event leaves the editor open (arrow keys on a closed select)', () => {
    // On Windows/Linux, ArrowDown/ArrowUp on a closed, focused <select> steps the value and
    // fires `change` per keystroke with no popup involved. F2 must survive the first arrow press.
    const onEditCommit = vi.fn();
    const list = mount({ onEditCommit });
    list.apply(reset(0, mkRows(0, 3), 3));
    key('ArrowDown'); // focus row 1
    list.beginEdit();

    const editor = editorOf(1)!;
    editor.value = 'in_progress';
    editor.dispatchEvent(new Event('change', { bubbles: true }));

    expect(onEditCommit).not.toHaveBeenCalled();
    expect(list.editing).toEqual({ rank: 1, columnKey: 'status' }); // still editing
    expect(editorOf(1)).toBe(editor); // editor never torn down
  });

  it('blurring the editor commits the live value and returns focus to the grid', () => {
    const onEditCommit = vi.fn();
    const list = mount({ onEditCommit });
    list.apply(reset(0, mkRows(0, 3), 3));
    key('ArrowDown'); // focus row 1
    list.beginEdit();

    const editor = editorOf(1)!;
    editor.value = 'completed';
    editor.dispatchEvent(new Event('change', { bubbles: true })); // provisional, no commit yet
    editor.dispatchEvent(new FocusEvent('blur', { bubbles: false }));

    expect(onEditCommit).toHaveBeenCalledTimes(1);
    expect(onEditCommit).toHaveBeenCalledWith({
      rank: 1,
      row: { id: 't1', title: 'Task 1', status: 'todo' },
      columnKey: 'status',
      value: 'completed',
    });
    expect(list.editing).toBeNull(); // edit mode closed
    expect(editorOf(1)).toBeNull(); // cell reverted to read view
    expect(document.activeElement).toBe(container); // focus returned to the grid
  });

  it('Escape cancels the edit without committing and returns focus to the grid', () => {
    const onEditCommit = vi.fn();
    const list = mount({ onEditCommit });
    list.apply(reset(0, mkRows(0, 3), 3));
    list.beginEdit(); // edit row 0

    const editor = editorOf(0)!;
    editor.value = 'completed';
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(onEditCommit).not.toHaveBeenCalled();
    expect(list.editing).toBeNull();
    expect(editorOf(0)).toBeNull();
    expect(document.activeElement).toBe(container);
  });

  it('Enter inside the editor commits the selected value and returns focus', () => {
    const onEditCommit = vi.fn();
    const list = mount({ onEditCommit });
    list.apply(reset(0, mkRows(0, 3), 3));
    list.beginEdit();

    const editor = editorOf(0)!;
    editor.value = 'in_progress';
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(onEditCommit).toHaveBeenCalledWith({
      rank: 0,
      row: { id: 't0', title: 'Task 0', status: 'todo' },
      columnKey: 'status',
      value: 'in_progress',
    });
    expect(document.activeElement).toBe(container);
  });

  it('does not commit when the value is unchanged (no redundant write-path intent)', () => {
    const onEditCommit = vi.fn();
    const list = mount({ onEditCommit });
    list.apply(reset(0, mkRows(0, 3), 3));
    list.beginEdit();
    const editor = editorOf(0)!;
    editor.value = 'todo'; // same as current
    editor.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
    expect(onEditCommit).not.toHaveBeenCalled();
    expect(list.editing).toBeNull(); // blur still closes the editor
  });

  it('keeps grid navigation inert while editing (arrows feed the select, not the cursor)', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 5), 5));
    key('ArrowDown'); // cursor at 1
    list.beginEdit();
    expect(list.selectedRank).toBe(1);

    key('ArrowDown'); // must not move the roving cursor while an editor is open
    expect(list.selectedRank).toBe(1);
  });

  it('beginEdit is a no-op when the focused row has no editable column', () => {
    const readOnly: VirtualListColumn<Row>[] = [{ key: 'title', cell: (r) => r.title }];
    const list = mount({ columns: readOnly });
    list.apply(reset(0, mkRows(0, 3), 3));
    list.beginEdit();
    expect(list.editing).toBeNull();
  });
});

// Chromium fires `blur` on a focused element that is removed and WebKit does not, so each count is
// asserted as a number that holds in every engine.
describe('VirtualList — an open editor whose row leaves the rendered rows', () => {
  const scrolledTo = (top: number): Promise<void> =>
    new Promise((done) => {
      container.addEventListener('scroll', () => done(), { once: true });
      container.scrollTop = top;
    });

  it('commits once when the user scrolls away, before any row is rendered again', async () => {
    const commits: Array<{ readonly rank: number; readonly row: Row; readonly value: string }> = [];
    let shown: string | null | undefined;
    const list = mount({
      onEditCommit: ({ rank, row, value }) => {
        commits.push({ rank, row, value });
        shown = container.querySelector('[data-rowindex="0"]')?.textContent;
        // What a store that answers at once does.
        const rows = mkRows(0, 200).with(rank, { ...row, status: value });
        list.apply(reset(0, rows, 200));
      },
    });
    container.style.height = '100px';
    const rows = mkRows(0, 200);
    list.apply(reset(0, rows, 200));
    list.beginEdit();
    await userEvent.selectOptions(editorOf(0)!, 'completed');
    await scrolledTo(100 * ROW_H);

    expect(commits).toEqual([{ rank: 0, row: rows[0], value: 'completed' }]);
    expect(shown).toContain('Task 0'); // its row was still there
    expect(list.editing).toBeNull();
    expect(document.activeElement).toBe(container);
    expect(container.querySelector('[data-rowindex="100"]')?.textContent).toContain('Task 100');
    await scrolledTo(0);
    expect(container.querySelector('[data-rowindex="0"]')?.textContent).toContain('completed');
    expect(commits).toHaveLength(1);
  });

  it('commits nothing when a delta takes the row away', async () => {
    const onEditCommit = vi.fn();
    const list = mount({ onEditCommit });
    for (const gone of [
      { kind: 'window', start: 100, rows: mkRows(100, 5) },
      reset(0, [null as unknown as Row, ...mkRows(1, 4)], 200),
    ] satisfies ProjectionDelta<Row>[]) {
      list.apply(reset(0, mkRows(0, 5), 200));
      list.beginEdit();
      await userEvent.selectOptions(editorOf(0)!, 'completed');
      list.apply(gone);
      expect(list.editing).toBeNull();
      expect(document.activeElement).toBe(container);
    }
    expect(onEditCommit).not.toHaveBeenCalled();
  });
});

describe('VirtualList — identity-keyed inline editor under live sync', () => {
  const rowId = (r: Row): string => r.id;

  it('closes the editor rather than re-attaching to the row that now occupies its rank', () => {
    // The user F2s task t0's status cell; a sync patch re-ranks so t1 leads.
    const onEditCommit = vi.fn();
    const list = mount({ rowId, onEditCommit });
    list.apply(reset(0, mkRows(0, 2), 2));
    list.beginEdit(); // edit t0 (rank 0)
    expect(list.editing).toEqual({ rank: 0, columnKey: 'status' });

    // Sync re-ranks: t1 now leads, t0 follows to rank 1.
    list.apply(
      patch(
        [
          { pos: 0, row: { id: 't1', title: 'Task 1', status: 'todo' } },
          { pos: 1, row: { id: 't0', title: 'Task 0', status: 'todo' } },
        ],
        2
      )
    );

    // The editor must follow t0 to its new rank — never silently adopt t1's value at rank 0.
    expect(list.editing).toEqual({ rank: 1, columnKey: 'status' });
    expect(editorOf(0)).toBeNull();
    const editor = editorOf(1)!;
    expect(editor.value).toBe('todo');

    editor.value = 'completed';
    editor.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
    expect(onEditCommit).toHaveBeenCalledWith({
      rank: 1,
      row: { id: 't0', title: 'Task 0', status: 'todo' },
      columnKey: 'status',
      value: 'completed',
    });
  });

  it('closes the editor when its row leaves the result set entirely', () => {
    const onEditCommit = vi.fn();
    const list = mount({ rowId, onEditCommit });
    list.apply(reset(0, mkRows(0, 3), 3));
    list.selectIndex(1);
    list.beginEdit(); // edit t1 (rank 1)
    expect(list.editing).toEqual({ rank: 1, columnKey: 'status' });

    // Sync removes t1: t2 shifts up, count drops to 2.
    list.apply(
      patch(
        [
          { pos: 1, row: { id: 't2', title: 'Task 2', status: 'todo' } },
          { pos: 2, row: null },
        ],
        2
      )
    );

    expect(list.editing).toBeNull(); //
    expect(onEditCommit).not.toHaveBeenCalled(); //
  });

  it('an uncommitted editor value survives a re-rank of its row and Enter commits it once', () => {
    const onEditCommit = vi.fn();
    const list = mount({ rowId, onEditCommit });
    list.apply(reset(0, mkRows(0, 3), 3));
    list.beginEdit(); // edit t0's status
    const before = editorOf(0);
    if (!before) throw new Error('no editor at rank 0');
    // The user arrows to "In progress" but has not pressed Enter.
    before.value = 'in_progress';

    // A sync re-ranks t0 from rank 0 to rank 2 while the editor is open.
    list.apply(
      patch(
        [
          { pos: 0, row: { id: 't1', title: 'Task 1', status: 'todo' } },
          { pos: 1, row: { id: 't2', title: 'Task 2', status: 'todo' } },
          { pos: 2, row: { id: 't0', title: 'Task 0', status: 'todo' } },
        ],
        3
      )
    );

    expect(list.editing).toEqual({ rank: 2, columnKey: 'status' });
    const after = editorOf(2);
    expect(after?.value).toBe('in_progress'); // the user's choice is still there
    after?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    expect(onEditCommit).toHaveBeenCalledTimes(1); //
    expect(onEditCommit).toHaveBeenCalledWith({
      rank: 2,
      row: { id: 't0', title: 'Task 0', status: 'todo' },
      columnKey: 'status',
      value: 'in_progress',
    }); //

    // The draft belonged to that edit only: the next edit seeds from the row again.
    list.selectIndex(2);
    list.beginEdit();
    expect(editorOf(2)?.value).toBe('todo');
  });

  it('a window delta that moves rows takes the cursor and the open editor along', async () => {
    const onEditCommit = vi.fn();
    const list = mount({ rowId, onEditCommit });
    list.apply(reset(0, mkRows(0, 3), 50));
    list.beginEdit();
    await userEvent.selectOptions(editorOf(0)!, 'completed');

    const above: Row = { id: 'new', title: 'New', status: 'todo' };
    list.apply({ kind: 'window', start: 0, rows: [above, ...mkRows(0, 2)] });
    expect(list.selectedRank).toBe(1);
    expect(list.editing).toEqual({ rank: 1, columnKey: 'status' });
    await userEvent.keyboard('{Enter}');
    expect(onEditCommit).toHaveBeenCalledExactlyOnceWith({
      rank: 1,
      row: mkRows(0, 1)[0],
      columnKey: 'status',
      value: 'completed',
    });
  });

  it('a window delta that only scrolls leaves the cursor at its rank', () => {
    const list = mount({ rowId });
    list.apply(reset(0, mkRows(0, 10), 50));
    list.selectIndex(4);
    list.apply({ kind: 'window', start: 2, rows: mkRows(2, 10) });
    expect(list.selectedRank).toBe(4);
    list.apply({ kind: 'window', start: 30, rows: mkRows(30, 10) });
    expect(list.selectedRank).toBe(4);
  });

  it('without rowId, the editor stays rank-based across a re-rank (documented fallback)', () => {
    const list = mount(); // no rowId
    list.apply(reset(0, mkRows(0, 2), 2));
    list.beginEdit(); // edit t0 (rank 0)

    list.apply(
      patch(
        [
          { pos: 0, row: { id: 't1', title: 'Task 1', status: 'todo' } },
          { pos: 1, row: { id: 't0', title: 'Task 0', status: 'todo' } },
        ],
        2
      )
    );

    // No identity to track: the editor stays pinned to rank 0.
    expect(list.editing).toEqual({ rank: 0, columnKey: 'status' }); //
  });
});
