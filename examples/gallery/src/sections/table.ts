import {
  applyTableQuery,
  createTable,
  defineTable,
  type SortDirection,
  type TableColumn,
  type TableSortState,
} from '@statebloom/view/table';
import { html, signal } from '@statebloom/view/view';
import { mountInto } from '../mount.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';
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
  element.className = 'gallery-vlist';
  const show = (sort: TableSortState | null): void => {
    const query = { columnFilters: {}, globalFilter: '', sort };
    element.configuration = {
      caption: 'Tasks, element',
      columns: ELEMENT_COLUMNS,
      gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)',
      overscan: 0,
      rowHeight: 36,
      rowId: (row: Task) => row.id,
      rows: applyTableQuery(tasks, query, ELEMENT_COLUMNS),
      sort,
      viewportHeight: 216,
    };
  };
  element.addEventListener('sort-change', ({ detail: { columnKey, direction } }) =>
    show(direction === 'none' ? null : { columnKey, direction })
  );
  show(null);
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
  ],
  render: () => {
    defineTable(); // registers <sb-table>
    const original = makeTasks(500);
    const opened = signal('none');
    const selected = signal('nothing');
    const order = signal('unsorted');
    const grid = mountInto('gallery-vlist', (container) => {
      const table = createTable<Task>({
        caption: 'Tasks',
        columns: [
          { key: 'title', header: 'Task', cell: (row) => row.title, sortable: true },
          { key: 'owner', header: 'Owner', cell: (row) => row.owner, sortable: true },
          { key: 'status', header: 'Status', cell: (row) => row.status, sortable: true },
        ],
        container,
        gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)',
        onActivate: (_rank, row) => opened.set(row?.title ?? 'none'),
        onSelectionChange: (ranks, _rows, _ids, all) =>
          selected.set(all === undefined ? `${ranks.length} rows` : 'every row'),
        onSort: (key, direction) => {
          order.set(direction === 'none' ? 'unsorted' : `${key} ${direction}`);
          const rows = sorted(original, key as keyof Task, direction);
          table.apply({ result: { count: rows.length, rows, start: 0 }, type: 'reset' });
        },
        // Six whole rows under the header (gallery.css gives the container 36px + 6 x 36px) and no
        // overscan: a row cut off by the container's edge would still be laid out over the
        // content below it.
        overscan: 0,
        rowHeight: 36,
        rowId: (row) => row.id,
        viewportHeight: 216,
      });
      table.apply({ result: { count: original.length, rows: original, start: 0 }, type: 'reset' });
    });
    return html`<div class="gallery-stack">
      <h3 class="gallery-label">Sort by any header, select rows, open one with Enter</h3>
      ${grid}
      <div class="gallery-row">
        ${readout('Order', () => order())} ${readout('Selected', () => selected())}
        ${readout('Opened', () => opened())}
      </div>
      <h3 class="gallery-label">As an element</h3>
      ${elementDemo()}
    </div>`;
  },
};
