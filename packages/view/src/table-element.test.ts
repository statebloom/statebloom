// `<sb-table>`: what it adds to `<sb-virtual-list>` (virtual-list-element.test.ts), driven the way a host
// that owns the sort and the filters drives it.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { applyTableQuery } from './table-query.js';
import {
  defineTable,
  type SortChangeDetail,
  type TableConfiguration,
  type TableElement,
} from './table-element.js';
import type { TableColumn, TableSortState } from './table.js';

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

const config = (extra: Partial<TableConfiguration<City>> = {}): TableConfiguration<City> => ({
  caption: 'Cities',
  columns: COLUMNS,
  rowHeight: 20,
  rowId: (row) => row.id,
  rows: CITIES,
  ...extra,
});

function mount(configuration: TableConfiguration<City>): TableElement<City> {
  const element: TableElement<City> = document.createElement('sb-table');
  element.style.height = '200px';
  element.configuration = configuration;
  document.body.append(element);
  return element;
}

/** A host that keeps the sort and the search term and answers with the rows for them. */
function mountHost() {
  let sort: TableSortState | null = null;
  let globalFilter = '';
  const heard: SortChangeDetail[] = [];
  const show = (): void => {
    const query = { columnFilters: {}, globalFilter, sort };
    element.configuration = config({
      globalFilter,
      rows: applyTableQuery(CITIES, query, COLUMNS),
      sort,
    });
  };
  const element = mount(config());
  element.addEventListener('sort-change', ({ detail }) => {
    heard.push(detail);
    sort =
      detail.direction === 'none'
        ? null
        : { columnKey: detail.columnKey, direction: detail.direction };
    show();
  });
  return {
    element,
    heard,
    search(term: string): void {
      globalFilter = term;
      show();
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
  it('is a grid named by its caption, with the column template on every row', () => {
    const element = mount(config({ gridTemplateColumns: '3fr 1fr' }));
    const grid = element.querySelector<HTMLElement>('[role="grid"]')!;
    expect(grid.getAttribute('aria-label')).toBe('Cities');
    const widths = (): number[] =>
      [...header(element, 'Name').parentElement!.children].map(
        (cell) => cell.getBoundingClientRect().width
      );
    expect(widths()[0]! / widths()[1]!).toBeCloseTo(3, 1);
    element.configuration = config({ caption: 'Towns' });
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

  it('calls onSort too, and shows the sort a host sets', async () => {
    const onSort = vi.fn();
    const element = mount(
      config({ onSort, sort: { columnKey: 'people', direction: 'descending' } })
    );
    expect(header(element, 'People').getAttribute('aria-sort')).toBe('descending');
    await userEvent.click(header(element, 'People'));
    expect(onSort.mock.calls).toEqual([['people', 'none']]);
    element.configuration = config({ sort: { columnKey: 'name', direction: 'ascending' } });
    expect(header(element, 'Name').getAttribute('aria-sort')).toBe('ascending');
  });

  it('marks the headers a filter narrows, and puts filtered rows back', () => {
    const { element, search } = mountHost();
    const cork = element.querySelector('[data-rowindex="2"]')!.textContent;
    search('cork');
    expect(names(element)).toEqual(['Cork']);
    expect(header(element, 'Name').dataset.filtered).toBe('true');
    search('');
    expect(names(element)).toEqual(['Bergen', 'Aarhus', 'Cork']);
    expect(element.querySelector('[data-rowindex="2"]')!.textContent).toBe(cork);
    expect(header(element, 'Name').dataset.filtered).toBeUndefined();
  });

  it.each([
    ['in the document', (_element: HTMLElement): void => {}],
    ['while it is out of the document', (element: HTMLElement): void => element.remove()],
  ])('forgets the user’s sort when the configuration is reset %s', async (_name, before) => {
    const element = mount(config());
    await userEvent.click(header(element, 'Name'));
    expect(header(element, 'Name').getAttribute('aria-sort')).toBe('ascending');
    before(element);
    await Promise.resolve();
    element.configuration = null;
    expect(element.querySelector('[role="grid"]')).toBeNull();
    element.configuration = config();
    document.body.append(element);
    expect(header(element, 'Name').getAttribute('aria-sort')).toBe('none');
  });

  it('keeps the sort the user chose when its columns change', async () => {
    const element = mount(config());
    await userEvent.click(header(element, 'Name'));
    element.configuration = config({ columns: COLUMNS.toReversed() });
    expect(header(element, 'Name').getAttribute('aria-sort')).toBe('ascending');
  });
});
