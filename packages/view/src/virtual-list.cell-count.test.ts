// The development report of a grid with more than 4,000 rendered cells (SB408).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { capture } from './diagnostics.js';
import { defineTable, type TableElement } from './table-element.js';
import { type Column, type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
}

const columnsOf = (count: number): Column<Row>[] =>
  Array.from({ length: count }, (_, i) => ({ key: `c${i}`, cell: (r: Row) => r.id }));

const rowsOf = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `${i}` }));

let events: ReturnType<typeof capture>;
const lists: VirtualList<Row>[] = [];

const reports = (): string[] =>
  events.events.filter((e) => e.code === 'SB408').map((e) => e.message);

/** A list in a container with no height unless `height` is given. */
function mount(columns: number, rows: number, height?: number): VirtualList<Row> {
  const container = document.createElement('div');
  if (height !== undefined) container.style.height = `${height}px`;
  document.body.append(container);
  const list = createVirtualList<Row>({ container, rowHeight: 20, columns: columnsOf(columns) });
  lists.push(list);
  grow(list, rows);
  return list;
}

function grow(list: VirtualList<Row>, rows: number): void {
  list.apply({ type: 'reset', result: { rows: rowsOf(rows), start: 0, count: rows } });
}

beforeEach(() => {
  events = capture();
});

afterEach(() => {
  events.stop();
  for (const list of lists.splice(0)) list.destroy();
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
