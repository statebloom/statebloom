import { createVirtualList, defineVirtualList } from '@statebloom/view/virtual-list';
import { button } from '@statebloom/ui/button';
import { html, signal, type TemplateResult } from '@statebloom/view';
import { mountInto } from '../mount.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';
import { selectionText } from '../selection.js';
import { makeTasks, TASK_STATUSES, type Task } from '../tasks.js';

/** The rows left out of a select-all, for the readout. */
const excepted = ({ except }: { readonly except: readonly string[] }): string[] =>
  except.map((id) => `not ${id}`);

/** `<sb-virtual-list>` in a host that owns the rows and the selection and listens for events. */
function elementDemo(): TemplateResult {
  let rows = makeTasks(500);
  const chosen = signal<readonly string[]>([]);
  const element = document.createElement('sb-virtual-list');
  element.className = 'gallery-virtual-list';
  const columns = [
    { key: 'title', header: 'Task', cell: (row: Task) => row.title },
    {
      key: 'status',
      header: 'Status',
      cell: (row: Task) => row.status,
      edit: { options: TASK_STATUSES, value: (row: Task) => row.status },
    },
  ];
  Object.assign(element, {
    columns,
    label: 'Tasks, element',
    multiselectable: true,
    overscan: 0,
    rowHeight: 'calc(1lh + 0.75rem)',
    rowId: (row: Task) => row.id,
    rowLabel: (row: Task) => row.title,
    rows,
    selectionColumn: true,
  });
  element.addEventListener('edit-commit', ({ detail }) => {
    const status = TASK_STATUSES.find(({ value }) => value === detail.value)!.value;
    rows = rows.with(detail.rank, { ...(detail.row as Task), status });
    element.rows = rows;
  });
  // Every row is loaded, so each selected one is in `ids` and `detail.pending` is empty.
  element.addEventListener('selection-change', ({ detail }) => {
    chosen.set(detail.all === undefined ? detail.ids : ['every row', ...excepted(detail.all)]);
  });
  const pick = (): void => {
    element.selection = ['task-2', 'task-4'];
    chosen.set(['task-2', 'task-4']);
  };
  return html`${element}
    <div class="sb-cluster">
      ${button({ onClick: pick, variant: 'outline' }, 'Select two from code')}
      ${readout('Selected', () => chosen().join(', ') || 'nothing')}
    </div>`;
}

export const section: GallerySection = {
  id: 'virtual-list',
  title: 'Virtual list',
  group: 'Data display',
  module: '@statebloom/view/virtual-list',
  summary:
    'A virtual list of 2,000 rows that renders only the rows in view. It is one tab stop: arrows move the cursor by row and by cell, Space and Shift select rows, and an enumerated cell edits in place.',
  keys: [
    {
      keys: 'Arrow Down / Arrow Up',
      action: 'Move the cursor one row and select it; a multi-selection collapses.',
    },
    { keys: 'Page Down / Page Up', action: 'Move the cursor one page and select that row.' },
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
    {
      keys: 'Arrow Up (on the first row, with checkboxes)',
      action:
        'Move to the checkbox in the header. Space selects every row or clears the selection, and Arrow Down returns.',
    },
    {
      keys: 'Arrow Right / Arrow Left',
      action:
        'Move from the row to its cells, one at a time; Arrow Left from the first one returns to the row. Swapped in right-to-left.',
    },
    { keys: 'F2', action: 'Edit the active cell; on the row itself, its first editable cell.' },
    {
      keys: 'Enter',
      action: 'Edit the active cell; on the row itself or a read-only cell, open the row.',
    },
    {
      keys: 'Enter or F2 (on a cell that holds a control)',
      action:
        'Go to the control; Tab moves to the next one, and Escape or F2 returns to the grid. This demo has no such cell.',
    },
    {
      keys: 'Enter or Escape (in the editor)',
      action: 'Commit the chosen value, or cancel; focus returns to the grid.',
    },
  ],
  render: () => {
    defineVirtualList(); // registers <sb-virtual-list>
    const rows = makeTasks(2000);
    const opened = signal('none');
    const selected = signal('nothing');
    const edited = signal('none');
    const grid = mountInto('gallery-virtual-list', (container) => {
      container.setAttribute('aria-label', 'Tasks');
      const list = createVirtualList<Task>({
        columns: [
          { key: 'title', header: 'Task', cell: (row) => row.title },
          { key: 'owner', header: 'Owner', cell: (row) => row.owner },
          {
            key: 'status',
            header: 'Status',
            cell: (row) => row.status,
            edit: { options: TASK_STATUSES, value: (row) => row.status },
          },
        ],
        container,
        multiselectable: true,
        onRowActivate: (_rank, row) => opened.set(row?.title ?? 'none'),
        onEditCommit: ({ columnKey, rank, row, value }) => {
          const next = { ...row, [columnKey]: value } as Task;
          rows[rank] = next;
          edited.set(`${next.title} is now ${value}`);
          list.apply({ changes: [{ pos: rank, row: next }], count: rows.length, kind: 'patch' });
        },
        onSelectionChange: (...report) => selected.set(selectionText(...report)),
        // Few rows outside the grid's edge, for the browser checks that look at every rendered one.
        overscan: 0,
        rowHeight: 'calc(1lh + 0.75rem)',
        rowId: (row) => row.id,
      });
      list.apply({ result: { count: rows.length, rows, start: 0 }, kind: 'reset' });
    });
    return html`<div class="sb-stack">
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        Click a row or Tab into the grid, then use the keys below
      </h3>
      ${grid}
      <div class="sb-cluster">
        ${readout('Selected', () => selected())} ${readout('Opened', () => opened())}
        ${readout('Last edit', () => edited())}
      </div>
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        As an element, with a checkbox for each row
      </h3>
      ${elementDemo()}
    </div>`;
  },
};
