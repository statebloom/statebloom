// Query-model coverage for the headless Table. `table.a11y.test.ts` pins the sort seam; this file
// exercises the filter/query surface.
//
// The model under test is state + reflection only. Table stays headless: it renders no filter
// controls and never filters rows (the module header's "Table never re-sorts the data" applies to
// filtering verbatim), so there is no `onFilterChange` — a callback here could only ever echo the
// consumer's own `setFilters` call. The `@ts-expect-error` below pins that absence.
//
// Every assertion is on DOM/ARIA structure, never pixels.
import { afterEach, describe, expect, it } from 'vitest';
import { createTable, type TableColumn, type TableHandle } from './table.js';

interface Row {
  id: string;
  status: string;
  title: string;
}

// `title` is searchable but not sortable, and `status` is filterable and sortable. A column that is
// neither (`id`) is the negative control for reflection.
const columns: TableColumn<Row>[] = [
  { cell: (r) => r.id, header: 'ID', key: 'id' },
  { cell: (r) => r.title, header: 'Title', key: 'title', searchable: true, value: (r) => r.title },
  {
    cell: (r) => r.status,
    filterable: true,
    filterOptions: [
      { label: 'To do', value: 'todo' },
      { label: 'Done', value: 'done' },
    ],
    header: 'Status',
    key: 'status',
    sortable: true,
    value: (r) => r.status,
  },
];

let container: HTMLElement;
let current: TableHandle<Row> | undefined;

function mount(opts: Partial<Parameters<typeof createTable<Row>>[0]> = {}): TableHandle<Row> {
  container = document.createElement('div');
  document.body.append(container);
  current = createTable<Row>({
    caption: 'Tasks',
    columns,
    container,
    rowHeight: 20,
    viewportHeight: 100,
    ...opts,
  });
  return current;
}

const headerCell = (colIndex: number): HTMLElement =>
  container.querySelector<HTMLElement>(
    `[role="row"][aria-rowindex="1"] [role="columnheader"][aria-colindex="${colIndex}"]`
  )!;

const ID = 1;
const TITLE = 2;
const STATUS = 3;

afterEach(() => {
  current?.dispose();
  current = undefined;
  container?.remove();
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
});

describe('Table — query model defaults (additive: absent options change nothing)', () => {
  it('starts with an empty query', () => {
    const table = mount();
    expect(table.query).toEqual({ columnFilters: {}, globalFilter: '', sort: null });
    expect(table.filters).toEqual({});
    expect(table.globalFilter).toBe('');
  });

  it('reflects no data-filtered anywhere when no filter options are supplied', () => {
    mount();
    expect(headerCell(ID).dataset.filtered).toBeUndefined();
    expect(headerCell(TITLE).dataset.filtered).toBeUndefined();
    expect(headerCell(STATUS).dataset.filtered).toBeUndefined();
  });

  it('honours controlled INITIAL filters + globalFilter at mount, like the existing `sort` option', () => {
    const table = mount({ filters: { status: ['todo'] }, globalFilter: 'design' });
    expect(table.query).toEqual({
      columnFilters: { status: ['todo'] },
      globalFilter: 'design',
      sort: null,
    });
    expect(headerCell(STATUS).dataset.filtered).toBe('');
    expect(headerCell(TITLE).dataset.filtered).toBe(''); // searchable + a live search
  });
});

describe('Table — data-filtered reflection', () => {
  it('sets data-filtered on a filterable header and clears it when the value set is emptied', () => {
    const table = mount();
    table.setFilters({ status: ['todo'] });
    expect(headerCell(STATUS).dataset.filtered).toBe('');
    // An empty array is "unfiltered".
    table.setFilters({ status: [] });
    expect(headerCell(STATUS).dataset.filtered).toBeUndefined();
  });

  it('sets data-filtered on a SEARCHABLE header from the global filter, and clears it', () => {
    const table = mount();
    table.setGlobalFilter('design');
    expect(headerCell(TITLE).dataset.filtered).toBe('');
    expect(headerCell(STATUS).dataset.filtered).toBeUndefined(); // not searchable
    table.setGlobalFilter('');
    expect(headerCell(TITLE).dataset.filtered).toBeUndefined();
  });

  it('treats a whitespace-only global filter as NO search', () => {
    const table = mount();
    table.setGlobalFilter('   ');
    expect(table.globalFilter).toBe('   '); // state is verbatim…
    expect(headerCell(TITLE).dataset.filtered).toBeUndefined(); // …but nothing is narrowed
  });

  it('does NOT reflect data-filtered on a column that is neither filterable nor searchable', () => {
    const table = mount();
    table.setFilters({ id: ['t1'], title: ['x'] });
    expect(headerCell(ID).dataset.filtered).toBeUndefined();
    // `title` is searchable but not filterable: a column filter naming it narrows nothing here.
    expect(headerCell(TITLE).dataset.filtered).toBeUndefined();
  });

  it('removes data-filtered on dispose()', () => {
    const table = mount();
    table.setFilters({ status: ['todo'] });
    table.setGlobalFilter('design');
    const status = headerCell(STATUS);
    const title = headerCell(TITLE);
    table.dispose();
    current = undefined;
    expect(status.dataset.filtered).toBeUndefined();
    expect(title.dataset.filtered).toBeUndefined();
  });
});

describe('Table — a filterable/searchable column is handled in the SAME header pass as sortable ones', () => {
  it('reaches a searchable-but-not-sortable header for reflection', () => {
    const table = mount();
    table.setGlobalFilter('design');
    // A header loop that skipped non-sortable columns would never collect this cell; this assertion
    // pins that one pass reaches sortable and searchable/filterable headers alike.
    expect(headerCell(TITLE).dataset.filtered).toBe('');
  });

  it('gives a filterable/searchable-but-not-sortable header NO sort affordance and NO aria-sort', () => {
    const table = mount();
    table.setGlobalFilter('design');
    // A spurious `aria-sort="none"` or a sort hook (`data-sortable`) on a header with nothing to
    // activate is an a11y defect, not harmless extra markup.
    expect(headerCell(TITLE).hasAttribute('aria-sort')).toBe(false);
    expect(headerCell(TITLE).hasAttribute('data-sortable')).toBe(false);
    expect(headerCell(TITLE).textContent).toBe('Title');
    // …while the sortable+filterable column keeps its sort state and hook.
    expect(headerCell(STATUS).getAttribute('aria-sort')).toBe('none');
    expect(headerCell(STATUS).hasAttribute('data-sortable')).toBe(true);
  });

  it('reaches a FILTERABLE-but-not-sortable header too (not just a searchable one)', () => {
    // `status` in the shared fixture is filterable and sortable, so it enters the loop through the
    // `sortable` door. This mount removes that door entirely.
    const table = mount({
      columns: [
        { cell: (r: Row) => r.id, header: 'ID', key: 'id' },
        { cell: (r: Row) => r.status, filterable: true, header: 'Status', key: 'status' },
      ],
    });
    table.setFilters({ status: ['todo'] });
    expect(headerCell(2).dataset.filtered).toBe('');
    expect(headerCell(2).hasAttribute('aria-sort')).toBe(false);
    expect(headerCell(2).hasAttribute('data-sortable')).toBe(false);
  });

  it('keeps sort and filter reflection independent on one column that is both', () => {
    const table = mount();
    table.setFilters({ status: ['todo'] });
    table.setSort({ columnKey: 'status', direction: 'descending' });
    expect(headerCell(STATUS).dataset.filtered).toBe('');
    expect(headerCell(STATUS).dataset.sort).toBe('descending');
    table.setSort(null);
    expect(headerCell(STATUS).dataset.sort).toBeUndefined();
    expect(headerCell(STATUS).dataset.filtered).toBe(''); // clearing the sort keeps the filter
  });
});

describe('Table — `query` composes sort + both filter kinds', () => {
  it('exposes sort and filters as ONE derived object', () => {
    const table = mount();
    table.setSort({ columnKey: 'status', direction: 'ascending' });
    table.setGlobalFilter('design');
    table.setFilters({ status: ['todo'] });
    expect(table.query).toEqual({
      columnFilters: { status: ['todo'] },
      globalFilter: 'design',
      sort: { columnKey: 'status', direction: 'ascending' },
    });
  });

  it('is a live read, not a snapshot cached at mount', () => {
    const table = mount();
    const before = table.query;
    table.setFilters({ status: ['done'] });
    expect(before.columnFilters).toEqual({}); // the earlier read did not mutate under the caller
    expect(table.query.columnFilters).toEqual({ status: ['done'] });
  });

  it('round-trips `query.sort` back through setSort (one TableSortState type)', () => {
    const table = mount();
    table.setSort({ columnKey: 'status', direction: 'descending' });
    const { sort } = table.query;
    table.setSort(null);
    table.setSort(sort);
    expect(table.sort).toEqual({ columnKey: 'status', direction: 'descending' });
    expect(headerCell(STATUS).getAttribute('aria-sort')).toBe('descending');
  });

  it('does not fire onSortChange when filter state changes (no gesture, no hook)', () => {
    const calls: Array<[string, string]> = [];
    const table = mount({
      onSortChange: (columnKey, direction) => calls.push([columnKey, direction]),
    });
    table.setFilters({ status: ['todo'] });
    table.setGlobalFilter('design');
    expect(calls).toEqual([]);
  });

  it('has no onFilterChange option (AC#2 — deliberate, pinned at the type level)', () => {
    // @ts-expect-error `onFilterChange` is deliberately absent — the primitive renders no
    // filter controls, so a filter hook could only echo the consumer's own setFilters call.
    const table = mount({ onFilterChange: () => undefined });
    expect(table.query.columnFilters).toEqual({});
  });
});
