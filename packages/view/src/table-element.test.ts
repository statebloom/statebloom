// `<sb-table>`: what it adds to `<sb-virtual-list>` (virtual-list-element.test.ts), driven the way a host
// that owns the sort and the filters drives it.
import { render } from 'lit-html';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { applyTableQuery } from './table-query.js';
import { defineTable, table, type SortChangeDetail, type TableElement } from './table-element.js';
import type { TableColumn } from './table.js';

interface City {
  readonly id: string;
  readonly name: string;
  readonly people: number;
}

const CITIES: readonly City[] = [
  { id: 'b', name: 'Bergen', people: 290 },
  { id: 'a', name: 'Aarhus', people: 360 },
  { id: 'c', name: 'Cork', people: 220 },
];
const COLUMNS: ReadonlyArray<TableColumn<City>> = [
  {
    cell: (row) => row.name,
    header: 'Name',
    key: 'name',
    searchable: true,
    sortable: true,
    value: (row) => row.name,
  },
  {
    cell: (row) => row.people,
    header: 'People',
    key: 'people',
    sortable: true,
    value: (row) => row.people,
  },
];

type Options = Partial<TableElement<City>>;

function mount(extra: Options = {}): TableElement<City> {
  const element: TableElement<City> = document.createElement('sb-table');
  element.style.height = '200px';
  Object.assign(element, {
    caption: 'Cities',
    columns: COLUMNS,
    rowHeight: 20,
    rowId: (row: City) => row.id,
    rows: CITIES,
    ...extra,
  } satisfies Options);
  document.body.append(element);
  return element;
}

/** Write options, and wait until they show. */
function write(element: TableElement<City>, next: Options): Promise<void> {
  Object.assign(element, next);
  return element.updateComplete;
}

/** A host that answers the sort and the search term with the rows for them. */
function mountHost() {
  const heard: SortChangeDetail[] = [];
  const element = mount();
  const rows = (): void => {
    const { globalFilter, sort = null } = element;
    element.rows = applyTableQuery(CITIES, { columnFilters: {}, globalFilter, sort }, COLUMNS);
  };
  element.addEventListener('sort-change', ({ detail }) => {
    heard.push(detail);
    rows();
  });
  return {
    element,
    heard,
    search(term: string): Promise<void> {
      element.globalFilter = term;
      rows();
      return element.updateComplete;
    },
  };
}

const header = (element: Element, name: string): HTMLElement =>
  [...element.querySelectorAll<HTMLElement>('[role="columnheader"]')].find(
    (cell) => cell.textContent === name
  )!;
const names = (element: Element): string[] =>
  [...element.querySelectorAll('[data-rowindex] > .name')].map((cell) => cell.textContent);

beforeAll(() => defineTable());
afterEach(() => document.body.replaceChildren());

describe('<sb-table>', () => {
  it('is a grid named by its caption, with the column template on every row', async () => {
    const element = mount({ gridTemplateColumns: '3fr 1fr' });
    const grid = element.querySelector<HTMLElement>('[role="grid"]')!;
    expect(grid.getAttribute('aria-label')).toBe('Cities');
    const widths = (): number[] =>
      [...header(element, 'Name').parentElement!.children].map(
        (cell) => cell.getBoundingClientRect().width
      );
    expect(widths()[0]! / widths()[1]!).toBeCloseTo(3, 1);
    await write(element, { caption: 'Towns', gridTemplateColumns: undefined });
    expect(grid.getAttribute('aria-label')).toBe('Towns');
    expect(widths()[0]! / widths()[1]!).toBeCloseTo(1, 1);
  });

  it('sorts through its host, by click and by keyboard, and keeps the cursor on its row', async () => {
    const { element, heard } = mountHost();
    await userEvent.click(element.querySelector('[data-rowindex="0"]')!);
    await userEvent.click(header(element, 'Name'));
    expect(heard).toEqual([{ columnKey: 'name', direction: 'ascending' }]);
    expect(names(element)).toEqual(['Aarhus', 'Bergen', 'Cork']);
    expect(header(element, 'Name').getAttribute('aria-sort')).toBe('ascending');
    expect(element.querySelector('[data-cursor] > .name')!.textContent).toBe('Bergen');
    await userEvent.keyboard('{ArrowRight}{Enter}');
    expect(heard.at(-1)).toEqual({ columnKey: 'people', direction: 'ascending' });
    expect(names(element)).toEqual(['Cork', 'Bergen', 'Aarhus']);
    expect(header(element, 'Name').getAttribute('aria-sort')).toBe('none');
    // The header row keeps the grid's focus through the new rows.
    await userEvent.keyboard('{Enter}');
    expect(heard.at(-1)).toEqual({ columnKey: 'people', direction: 'descending' });
  });

  it('shows the sort a host sets, and keeps the one the user chose current', async () => {
    const element = mount({ sort: { columnKey: 'people', direction: 'descending' } });
    expect(header(element, 'People').getAttribute('aria-sort')).toBe('descending');
    const read: unknown[] = [];
    element.addEventListener('sort-change', () => read.push(element.sort));
    await userEvent.click(header(element, 'People'));
    await userEvent.click(header(element, 'People'));
    expect(read).toEqual([null, { columnKey: 'people', direction: 'ascending' }]);
    await write(element, { sort: { columnKey: 'name', direction: 'ascending' } });
    expect(header(element, 'Name').getAttribute('aria-sort')).toBe('ascending');
    expect(header(element, 'People').getAttribute('aria-sort')).toBe('none');
    await write(element, { sort: undefined });
    expect(header(element, 'Name').getAttribute('aria-sort')).toBe('none');
    expect(read).toHaveLength(2);
  });

  it('marks the headers a filter narrows, and puts filtered rows back', async () => {
    const { element, search } = mountHost();
    const cork = element.querySelector('[data-rowindex="2"]')!.textContent;
    await search('cork');
    expect(names(element)).toEqual(['Cork']);
    expect(header(element, 'Name').dataset.filtered).toBe('');
    await search('');
    expect(names(element)).toEqual(['Bergen', 'Aarhus', 'Cork']);
    expect(element.querySelector('[data-rowindex="2"]')!.textContent).toBe(cork);
    expect(header(element, 'Name').dataset.filtered).toBeUndefined();
  });

  it('keeps the sort the user chose when its columns change', async () => {
    const element = mount();
    await userEvent.click(header(element, 'Name'));
    await write(element, { columns: COLUMNS.toReversed() });
    expect(header(element, 'Name').getAttribute('aria-sort')).toBe('ascending');
  });

  it('shows the rows in view as soon as other columns show in a scrolled table', async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => ({
      id: `r${i}`,
      name: `City ${i}`,
      people: i,
    }));
    const element = mount({ rows });
    const container = element.querySelector<HTMLElement>('[role="grid"]')!;
    const row = (rank: number) => element.querySelector(`[data-rowindex="${rank}"]`);
    container.scrollTop = 2000;
    await expect.poll(() => row(100)).not.toBeNull();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);

    await write(element, { columns: COLUMNS.slice(0, 1) });
    expect(container.scrollTop).toBe(2000);
    expect(row(100)?.textContent).toBe('City 100');
  });

  it('table() renders it with typed rows and callbacks', async () => {
    const sorted: SortChangeDetail[] = [];
    const host = document.createElement('div');
    document.body.append(host);
    render(
      table({
        caption: 'Cities',
        columns: COLUMNS,
        onSortChange: (detail) => sorted.push(detail),
        rowHeight: 20,
        rowId: (row) => row.id,
        rows: CITIES,
        viewportHeight: 100,
      }),
      host
    );
    await userEvent.click(header(host, 'Name'));
    expect(sorted).toEqual([{ columnKey: 'name', direction: 'ascending' }]);
  });
});
