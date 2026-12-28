// The first page: a table of the tasks with a filter and sorting. `table()` shows the rows it is given,
// in the order it is given them. This page filters and sorts them with `applyTableQuery`; for more rows
// than you want to load, send the same query to your server instead.
import { badge, type BadgeTone } from '@statebloom/ui/badge';
import { button } from '@statebloom/ui/button';
import { emptyState } from '@statebloom/ui/emptyState';
import { input } from '@statebloom/ui/input';
import { announce, computed, defineView, html, signal } from '@statebloom/view';
import {
  applyTableQuery,
  table,
  type TableColumn,
  type TableSortState,
} from '@statebloom/view/table';
import { STATUSES, type Status, type Task } from './task';
import { openTaskDialog } from './task-dialog';
import { tasks } from './task-store';

const STATUS_TONES: Record<Status, BadgeTone> = {
  done: 'success',
  open: 'neutral',
  review: 'info',
};
const statusLabel = ({ status }: Task) =>
  STATUSES.find(({ value }) => value === status)?.label ?? '';

// `value` is what a column is filtered and sorted by.
const COLUMNS: ReadonlyArray<TableColumn<Task>> = [
  {
    cell: ({ title }) => title,
    header: 'Title',
    key: 'title',
    searchable: true,
    sortable: true,
    value: ({ title }) => title,
  },
  {
    cell: ({ owner }) => owner,
    header: 'Owner',
    key: 'owner',
    searchable: true,
    sortable: true,
    value: ({ owner }) => owner,
  },
  {
    cell: (task) => badge({ tone: STATUS_TONES[task.status] }, statusLabel(task)),
    header: 'Status',
    key: 'status',
    sortable: true,
    value: statusLabel,
  },
];

export const TasksPage = defineView({
  tag: 'sb-tasks-page',
  state: (_inputs, host) => {
    const filter = signal('');
    const sort = signal<TableSortState | null>(null);
    const rows = computed(() =>
      applyTableQuery(tasks(), { columnFilters: {}, globalFilter: filter(), sort: sort() }, COLUMNS)
    );
    const count = computed(() => `${rows().length} of ${tasks().length} tasks`);
    return {
      clearFilter: () => {
        // The button that was pressed goes away with the empty state, and focus must not go with it.
        host.querySelector('sb-input')?.focus();
        filter.set('');
      },
      count,
      filter,
      rows,
      setFilter: (text: string) => {
        filter.set(text);
        // The count is away from the field the user is in. An empty result announces itself.
        if (rows().length > 0) announce(count());
      },
      sort,
    };
  },
  template: ({ clearFilter, count, filter, rows, setFilter, sort }) => html`
    <div class="sb-stack">
      <h1 class="sb-heading" data-size="lg">Tasks</h1>
      ${input({
        autocomplete: 'off',
        label: 'Filter by title or owner',
        onInput: setFilter,
        type: 'search',
        value: filter(),
      })}
      <p class="sb-text" data-size="sm">${count()}. Select one to edit it.</p>
      ${
        rows().length === 0
          ? emptyState({
              action: button({ onClick: clearFilter, variant: 'outline' }, 'Clear the filter'),
              announce: true,
              heading: `No task matches “${filter()}”`,
              headingLevel: 2,
            })
          : table({
              caption: 'Tasks',
              columns: COLUMNS,
              globalFilter: filter(),
              // Widths in rem grow with the text. On a narrow screen the table scrolls sideways.
              gridTemplateColumns: 'minmax(17rem, 2fr) minmax(10rem, 1fr) minmax(8rem, 1fr)',
              onRowActivate: ({ row }) => {
                if (row !== null) openTaskDialog(row);
              },
              onSortChange: ({ columnKey, direction }) =>
                sort.set(direction === 'none' ? null : { columnKey, direction }),
              // One line of text and room around it, at any text size.
              rowHeight: 'calc(1lh + 0.75rem)',
              rowId: ({ id }) => id,
              rows: rows(),
              sort: sort(),
            })
      }
    </div>
  `,
});

// Tells TypeScript and the template check of `npm run lint` that the tag exists.
declare global {
  interface HTMLElementTagNameMap {
    'sb-tasks-page': HTMLElement;
  }
}
