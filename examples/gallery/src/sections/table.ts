import {
  applyTableQuery,
  createTable,
  defineTable,
  type SortDirection,
  type TableColumn,
} from '@statebloom/view/table';
import { enableGrowingRows } from '@statebloom/view/growing-rows';
import { enableReorderableRows } from '@statebloom/view/reorderable-rows';
import { html, signal } from '@statebloom/view';
import { mountInto } from '../mount.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';
import { selectionText } from '../selection.js';
import { makeTasks, type Task } from '../tasks.js';

/** `rows` in the order `direction` asks for on `key`; `'none'` is the order the rows came in. */
function sorted(rows: readonly Task[], key: keyof Task, direction: SortDirection | 'none'): Task[] {
  if (direction === 'none') return [...rows];
  const sign = direction === 'ascending' ? 1 : -1;
  return rows.toSorted((a, b) => sign * a[key].localeCompare(b[key], 'en', { numeric: true }));
}

const ELEMENT_COLUMNS: ReadonlyArray<TableColumn<Task>> = [
  {
    key: 'title',
    header: 'Task',
    cell: (row) => row.title,
    sortable: true,
    value: (row) => row.title,
  },
  {
    key: 'owner',
    header: 'Owner',
    cell: (row) => row.owner,
    sortable: true,
    value: (row) => row.owner,
  },
];

/** `<sb-table>` in a host that answers `sort-change` with the rows in the new order. */
function elementDemo(): HTMLElement {
  const tasks = makeTasks(200);
  const element = document.createElement('sb-table');
  element.className = 'gallery-virtual-list';
  Object.assign(element, {
    caption: 'Tasks, element',
    columns: ELEMENT_COLUMNS,
    gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)',
    overscan: 0,
    rowHeight: 'calc(1lh + 0.75rem)',
    rowId: (row: Task) => row.id,
    rows: tasks,
  });
  element.addEventListener('sort-change', () => {
    const query = { columnFilters: {}, globalFilter: '', sort: element.sort ?? null };
    element.rows = applyTableQuery(tasks, query, ELEMENT_COLUMNS);
  });
  return element;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August'];

/** `<sb-table>` that scrolls sideways under the column that names the row. */
function pinnedDemo(): HTMLElement {
  const element = document.createElement('sb-table');
  element.className = 'gallery-virtual-list gallery-virtual-list-pinned';
  Object.assign(element, {
    caption: 'Hours per month',
    columns: [
      { key: 'title', header: 'Task', cell: (row: Task) => row.title, pinned: true },
      ...MONTHS.map((header, month) => ({
        cell: (row: Task) => `${(Number(row.id.slice('task-'.length)) * (month + 3)) % 40} h`,
        header,
        key: header,
      })),
    ],
    gridTemplateColumns: `12rem repeat(${MONTHS.length}, 8rem)`,
    overscan: 0,
    rowHeight: 'calc(1lh + 0.75rem)',
    rowId: (row: Task) => row.id,
    rows: makeTasks(200),
  });
  return element;
}

const NOTES = [
  'Waiting for the figures of the last quarter.',
  'Send it to the whole team once the two open questions about the date and the place are settled.',
  'Done.',
  'The first version was too long. Keep the summary, the table and the three points for the next meeting, and move the rest to an appendix.',
];

/** `<sb-table>` whose text wraps, in rows that are as high as it. */
function growingDemo(): HTMLElement {
  const element = document.createElement('sb-table');
  element.className = 'gallery-virtual-list gallery-virtual-list-growing';
  Object.assign(element, {
    caption: 'Notes',
    columns: [
      { key: 'title', header: 'Task', cell: (row: Task) => row.title },
      {
        key: 'note',
        header: 'Note',
        cell: (row: Task) => NOTES[Number(row.id.slice('task-'.length)) % NOTES.length],
      },
    ],
    gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 2fr)',
    overscan: 0,
    rowHeight: 'auto',
    rowId: (row: Task) => row.id,
    rows: makeTasks(200),
  });
  return element;
}

/** `<sb-table>` whose rows the user moves, in a host that shows each move. */
function reorderDemo(): HTMLElement {
  const element = document.createElement('sb-table');
  element.className = 'gallery-virtual-list';
  let tasks = makeTasks(200);
  Object.assign(element, {
    caption: 'Tasks in your order',
    columns: ELEMENT_COLUMNS.map((column) => ({ ...column, sortable: false })),
    gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)',
    overscan: 0,
    reorderColumn: true,
    rowHeight: 'calc(1lh + 0.75rem)',
    rowId: (row: Task) => row.id,
    rowLabel: (row: Task) => row.title,
    rows: tasks,
  });
  element.addEventListener('item-move', ({ detail: { id, previousId } }) => {
    const others = tasks.filter((task) => task.id !== id);
    const at = others.findIndex((task) => task.id === previousId) + 1;
    tasks = others.toSpliced(
      at,
      0,
      tasks.find((task) => task.id === id)!
    );
    element.rows = tasks;
  });
  return element;
}

export const section: GallerySection = {
  id: 'table',
  title: 'Table',
  group: 'Data display',
  module: '@statebloom/view/table',
  summary:
    'The virtual list with a caption and sortable headers: a header cycles unsorted, ascending and descending, and the caller sorts the rows.',
  keys: [
    { keys: 'Tab', action: 'Move into the grid or out of it; the headers are not Tab stops.' },
    { keys: 'Arrow Up (on the first row)', action: 'Move to the header row.' },
    {
      keys: 'Arrow Left / Arrow Right (on a header)',
      action:
        'Move to the previous or next sortable header. Home and End: first and last. Swapped in right-to-left.',
    },
    {
      keys: 'Enter or Space (on a header)',
      action: 'Sort by that column: ascending, then descending, then unsorted.',
    },
    { keys: 'Arrow Down (on a header)', action: 'Return to the cursor row.' },
    {
      keys: 'Arrow Down / Arrow Up',
      action: 'Move the cursor one row and select it; a multi-selection collapses.',
    },
    { keys: 'Page Down / Page Up', action: 'Move the cursor one page and select that row.' },
    {
      keys: 'Arrow Right / Arrow Left',
      action:
        'Move from the row to its cells, one at a time; Arrow Left from the first one returns to the row. Swapped in right-to-left.',
    },
    {
      keys: 'Home / End',
      action:
        'Move the cursor to the first or last row and select it; on a cell, move to the first or last cell of the row.',
    },
    {
      keys: 'Shift + any of the keys above',
      action: 'Extend the selection from the anchor to where the cursor moves.',
    },
    {
      keys: 'Ctrl/Cmd+Arrow Down / Arrow Up',
      action: 'Move the cursor and leave the selection as it is.',
    },
    {
      keys: 'Ctrl/Cmd+Home / End',
      action:
        'Move to the first or last row, or cell of the grid, and leave the selection as it is.',
    },
    { keys: 'Space', action: 'Add the cursor row to the selection, or remove it.' },
    { keys: 'Shift+Space', action: 'Select the rows from the anchor to the cursor.' },
    { keys: 'Ctrl/Cmd+A', action: 'Select every row.' },
    { keys: 'Escape', action: 'Clear the selection.' },
    { keys: 'Enter (on a row or cell)', action: 'Open the row.' },
    {
      keys: 'Alt+Arrow Up / Arrow Down',
      action: 'With handles: move the cursor row by one place.',
    },
    { keys: 'Enter (on the cell of a handle)', action: 'Open the menu that moves the row.' },
  ],
  render: () => {
    enableGrowingRows(); // for the grid with `rowHeight: 'auto'`
    enableReorderableRows(); // for the grid with `reorderColumn`
    defineTable(); // registers <sb-table>
    const original = makeTasks(500);
    const opened = signal('none');
    const selected = signal('nothing');
    const order = signal('unsorted');
    const grid = mountInto('gallery-virtual-list', (container) => {
      const table = createTable<Task>({
        caption: 'Tasks',
        columns: [
          { key: 'title', header: 'Task', cell: (row) => row.title, sortable: true },
          { key: 'owner', header: 'Owner', cell: (row) => row.owner, sortable: true },
          { key: 'status', header: 'Status', cell: (row) => row.status, sortable: true },
        ],
        container,
        gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)',
        multiselectable: true,
        onRowActivate: (_rank, row) => opened.set(row?.title ?? 'none'),
        onSelectionChange: (...report) => selected.set(selectionText(...report)),
        onSortChange: (key, direction) => {
          order.set(direction === 'none' ? 'unsorted' : `${key} ${direction}`);
          const rows = sorted(original, key as keyof Task, direction);
          table.apply({ result: { count: rows.length, rows, start: 0 }, kind: 'reset' });
        },
        // Few rows outside the grid's edge, for the browser checks that look at every rendered one.
        overscan: 0,
        rowHeight: 'calc(1lh + 0.75rem)',
        rowId: (row) => row.id,
      });
      table.apply({ result: { count: original.length, rows: original, start: 0 }, kind: 'reset' });
    });
    return html`<div class="sb-stack">
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        Sort by any header, select rows, open one with Enter
      </h3>
      ${grid}
      <div class="sb-cluster">
        ${readout('Order', () => order())} ${readout('Selected', () => selected())}
        ${readout('Opened', () => opened())}
      </div>
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
      ${elementDemo()}
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        Scroll sideways: the first column is pinned
      </h3>
      ${pinnedDemo()}
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">Rows as high as their text</h3>
      ${growingDemo()}
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        Drag a row by its handle, or use its menu
      </h3>
      ${reorderDemo()}
    </div>`;
  },
};
