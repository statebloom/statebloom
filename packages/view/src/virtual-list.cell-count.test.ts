// The development report of a grid with more than 4,000 rendered cells (SB408).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { capture } from './diagnostics.js';
import { defineTable, type TableElement } from './table-element.js';
import { type VirtualListColumn, type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
}

const columnsOf = (count: number): VirtualListColumn<Row>[] =>
  Array.from({ length: count }, (_, i) => ({ key: `c${i}`, cell: (r: Row) => r.id }));

const rowsOf = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `${i}` }));

let events: ReturnType<typeof capture>;
const lists: VirtualList<Row>[] = [];

const reports = (): string[] =>
  events.events.filter((e) => e.code === 'SB408').map((e) => e.message);

/** A list in a container with no height unless `height` is given, and columns of 120px with `width`. */
function mount(
  columns: number,
  rows: number,
  height?: number,
  width?: 'max-content' | '600px',
  hidden = false
): VirtualList<Row> & { container: HTMLElement } {
  const container = document.createElement('div');
  if (hidden) container.style.display = 'none';
  if (height !== undefined) container.style.height = `${height}px`;
  if (width !== undefined) {
    container.style.width = width;
    container.style.setProperty('--sb-virtual-list-columns', `repeat(${columns}, 120px)`);
  }
  document.body.append(container);
  const list = createVirtualList<Row>({ container, rowHeight: 20, columns: columnsOf(columns) });
  lists.push(list);
  grow(list, rows);
  return Object.assign(list, { container });
}

function grow(list: VirtualList<Row>, rows: number): void {
  list.apply({ kind: 'reset', result: { rows: rowsOf(rows), start: 0, count: rows } });
}

beforeEach(() => {
  events = capture();
});

afterEach(() => {
  events.stop();
  for (const list of lists.splice(0)) list.dispose();
  document.body.replaceChildren();
});

describe('a grid with too many rendered cells', () => {
  it('reports a grid without a height, once, also when the count grows', () => {
    const list = mount(10, 500);
    grow(list, 600);

    expect(reports()).toHaveLength(1);
    expect(reports()[0]).toContain('<div> renders 5000 cells (500 rows of 10 columns)');
  });

  it('reports a grid with a height and too many columns', () => {
    mount(500, 100, 200);

    expect(reports()).toHaveLength(1);
  });

  it('reports a grid that is as wide as its many columns', () => {
    mount(500, 100, 200, 'max-content');

    expect(reports()).toHaveLength(1);
    expect(reports()[0]).toContain('rows of 500 columns');
  });

  it('counts only the columns in view of a grid narrower than its columns', () => {
    mount(500, 500, undefined, '600px');

    expect(reports()).toEqual([]);

    mount(500, 600, undefined, '600px');

    expect(reports()[0]).toContain('renders 4200 cells (600 rows of 7 columns)');
  });

  it.each([
    ['narrower than its columns', '600px', 0],
    ['as wide as its columns', 'max-content', 1],
  ] as const)(
    'waits for a width before it judges a hidden grid %s',
    async (_name, width, expected) => {
      const list = mount(1000, 100, 200, width, true);
      expect(reports()).toEqual([]);

      list.container.style.display = '';
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

      expect(reports()).toHaveLength(expected);
    }
  );

  it('reports nothing at 4,000 cells, or for the rows a height leaves out', () => {
    mount(10, 400);
    mount(10, 10_000, 200);

    expect(reports()).toEqual([]);
  });

  it('names the element, and reports it once when its columns grow', async () => {
    const element = document.createElement('sb-table') as TableElement<Row>;
    defineTable();
    Object.assign(element, {
      caption: 'Rows',
      columns: columnsOf(10),
      rowHeight: 20,
      rowId: (row: Row) => row.id,
      rows: rowsOf(500),
    });
    document.body.append(element);
    await element.updateComplete;
    element.columns = columnsOf(12);
    await element.updateComplete;

    expect(reports()).toHaveLength(1);
    expect(reports()[0]).toContain('The grid of <sb-table> renders 5000 cells');
  });
});
