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

  /** Whether all of `cell` is inside the part of the grid that shows. */
  const inView = (element: Element, cell: Element): boolean => {
    const view = element.querySelector('[role="grid"]')!.getBoundingClientRect();
    const box = cell.getBoundingClientRect();
    return box.left >= view.left - 0.5 && box.right <= view.right + 0.5;
  };

  /** A table with a fixed and a minimum column, 330px together, in an element `width` pixels wide. */
  function mountColumns(dir: 'ltr' | 'rtl', width: number): TableElement<City> {
    const element = mount({ gridTemplateColumns: '150px minmax(180px, 1fr)' });
    element.dir = dir;
    element.style.width = `${width}px`;
    return element;
  }

  it.each(['ltr', 'rtl'] as const)(
    'scrolls sideways to the last column once the columns are wider than it, %s',
    async (dir) => {
      const long = { id: 'l', name: 'a long name '.repeat(20), people: 1 };
      const element = mountColumns(dir, 380);
      await write(element, { rows: [long, ...CITIES] });
      const container = element.querySelector<HTMLElement>('[role="grid"]')!;
      expect(container.scrollWidth).toBe(container.clientWidth);

      element.style.width = '240px';
      expect(container.scrollWidth).toBe(330);
      const header = [...element.querySelectorAll('[role="columnheader"]')];
      const body = [...element.querySelector('[data-rowindex="0"]')!.children];
      const boxes = (cells: Element[]) =>
        cells.map((cell) => {
          const { left, width } = cell.getBoundingClientRect();
          return [Math.round(left), Math.round(width)];
        });
      expect(boxes(header)).toEqual(boxes(body));
      expect(inView(element, header[1]!)).toBe(false);

      container.scrollLeft = dir === 'rtl' ? -1000 : 1000;
      expect(Math.abs(container.scrollLeft)).toBe(330 - container.clientWidth);
      expect(boxes(header)).toEqual(boxes(body));
      expect(inView(element, header[1]!)).toBe(true);
      expect(inView(element, body[1]!)).toBe(true);
    }
  );

  it.each(['ltr', 'rtl'] as const)(
    'brings the header and the cell the keys reach into view, %s',
    async (dir) => {
      const element = mountColumns(dir, 240);
      const container = element.querySelector<HTMLElement>('[role="grid"]')!;
      const forward = dir === 'rtl' ? '{ArrowLeft}' : '{ArrowRight}';
      const active = () =>
        document.getElementById(container.getAttribute('aria-activedescendant')!)!;
      const reaches = async (keys: string, text: string) => {
        await userEvent.keyboard(keys);
        expect(active().textContent).toBe(text);
        expect(inView(element, active())).toBe(true);
      };
      container.focus();

      await reaches(`{ArrowUp}${forward}`, 'People');
      await reaches('{Home}', 'Name');
      await reaches('{End}', 'People');
      await reaches(`{Home}{ArrowDown}${forward}${forward}`, '290');
      await reaches('{Home}', 'Bergen');
      await reaches('{End}', '290');
      // Back from a header to the cell the cursor was on.
      await reaches('{ArrowUp}{Home}{ArrowDown}', '290');
    }
  );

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
