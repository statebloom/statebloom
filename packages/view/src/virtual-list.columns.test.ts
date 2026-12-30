// A grid whose columns are wider than it renders only the cells in view, in three engines. The header has
// every cell, so it is what the body is compared with.
import { html } from 'lit-html';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { enableGrowingRows } from './growing-rows.js';
import { defineTable, type TableElement } from './table-element.js';
import {
  type VirtualListColumn,
  createVirtualList,
  type VirtualList,
  type VirtualListOptions,
} from './virtual-list.js';

interface Row {
  id: string;
}

const EDIT = {
  options: ['a', 'b', 'c'].map((value) => ({ label: value, value })),
  value: () => 'a',
};
const ROWS: readonly Row[] = Array.from({ length: 1000 }, (_, i) => ({ id: `r${i}` }));
const ROW_HEIGHT = 24;

const cell = vi.fn((row: Row, column: number): unknown => `${row.id}:${column}`);
const columnsOf = (
  count: number,
  extra: Readonly<Record<number, Partial<VirtualListColumn<Row>>>> = {}
): VirtualListColumn<Row>[] =>
  Array.from({ length: count }, (_, i) => ({
    cell: (row: Row) => cell(row, i),
    header: `H${i}`,
    key: `k${i}`,
    ...extra[i],
  }));

let container: HTMLElement;
let style: HTMLStyleElement;
const lists: VirtualList<Row>[] = [];

/** `count` columns of 120px in a grid that is 600px wide, unless `options` or `tracks` say otherwise. */
function mount(
  count: number,
  options: Partial<VirtualListOptions<Row>> = {},
  tracks = `repeat(${count}, 120px)`
): VirtualList<Row> {
  container.style.setProperty('--sb-virtual-list-columns', tracks);
  const list = createVirtualList<Row>({
    columns: columnsOf(count),
    container,
    label: 'Rows',
    rowHeight: ROW_HEIGHT,
    rowId: (row) => row.id,
    ...options,
  });
  lists.push(list);
  list.apply({
    result: { count: ROWS.length, rows: ROWS as Row[], start: 0 },
    kind: 'reset',
  });
  return list;
}

const frames = async (): Promise<void> => {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
};
const scrollSideways = async (left: number): Promise<void> => {
  // Firefox brings a field into view only some time after it got focus or a character.
  await frames();
  container.scrollLeft = left;
  await frames();
};
const rowOf = (rank: number, root: ParentNode = container): HTMLElement =>
  root.querySelector<HTMLElement>(`[data-rowindex="${rank}"]`)!;
/** The columns the row at `rank` renders, from 0. */
const rendered = (rank = 0, root?: ParentNode): number[] =>
  [...rowOf(rank, root).children].map((el) => Number(el.getAttribute('aria-colindex')) - 1);
const range = (start: number, end: number): number[] =>
  Array.from({ length: end - start }, (_, i) => start + i);
const cellAt = (rank: number, column: number, root: ParentNode = container): HTMLElement | null =>
  rowOf(rank, root).querySelector(`:scope > [aria-colindex="${column + 1}"]`);
const active = (): HTMLElement | null =>
  document.getElementById(container.getAttribute('aria-activedescendant') ?? '');

/** The greatest distance, in pixels, of an edge of a body cell from that of its header. */
function misaligned(): number {
  const headers = container.querySelectorAll('[role="columnheader"]');
  const distances = [...rowOf(0).children].map((el) => {
    const own = el.getBoundingClientRect();
    const head = headers[Number(el.getAttribute('aria-colindex')) - 1]!.getBoundingClientRect();
    return Math.max(Math.abs(own.left - head.left), Math.abs(own.right - head.right));
  });
  return Math.max(...distances);
}

/** The columns whose header is in view, wholly or in part. */
function inView(): number[] {
  const { left } = container.getBoundingClientRect();
  const right = left + container.clientWidth;
  return [...container.querySelectorAll('[role="columnheader"]')].flatMap((el, i) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.right > left + 1 && box.left < right - 1 ? [i] : [];
  });
}

beforeEach(async () => {
  await page.viewport(1000, 700);
  style = document.createElement('style');
  container = document.createElement('div');
  container.style.width = '600px';
  container.style.height = '200px';
  document.head.append(style);
  document.body.append(container);
});

afterEach(() => {
  for (const list of lists.splice(0)) list.dispose();
  document.body.replaceChildren();
  style.remove();
  cell.mockReset();
  cell.mockImplementation((row, column) => `${row.id}:${column}`);
});

describe('a grid whose columns are wider than it', () => {
  it.each([50, 200])(
    'renders the same cells of %i columns, and one row of them for a new row',
    async (count) => {
      mount(count);
      expect(rendered()).toEqual(range(0, 7));
      await scrollSideways(20 * 120);
      expect(rendered()).toEqual(range(18, 27));
      expect(container.getAttribute('aria-colcount')).toBe(String(count));
      expect(container.querySelectorAll('[role="columnheader"]')).toHaveLength(count);

      container.scrollTop = 100 * ROW_HEIGHT;
      await frames();
      cell.mockClear();
      container.scrollTop += ROW_HEIGHT;
      await frames();
      expect(cell.mock.calls.map(([, column]) => column)).toEqual(range(18, 27));
      expect(new Set(cell.mock.calls.map(([row]) => row.id)).size).toBe(1);
      const rows = container.querySelectorAll('[data-rowindex]').length;
      expect(container.querySelectorAll('[role="gridcell"]')).toHaveLength(rows * 9);
    }
  );

  it.each(['ltr', 'rtl'] as const)(
    'lines up with the header at both ends and in the middle, with hidden columns, %s',
    async (dir) => {
      style.textContent = `
        .k2, .k20 { display: none }
        @media (max-width: 700px) { .k5 { display: none } }
        [role='row'] { column-gap: 7px; padding-inline: 5px }`;
      container.dir = dir;
      mount(40, {}, '200px repeat(39, minmax(90px, 1fr))');
      const sign = dir === 'rtl' ? -1 : 1;
      const check = async (hidden: number[]): Promise<void> => {
        const end = container.scrollWidth - container.clientWidth;
        for (const left of [0, 500, end / 2, end]) {
          await scrollSideways(sign * left);
          expect(misaligned()).toBeLessThan(0.1);
          const cells = rendered();
          const seen = inView();
          expect(seen.length).toBeGreaterThan(3);
          expect(cells).toEqual(expect.arrayContaining(seen));
          expect(cells.length).toBeLessThanOrEqual(seen.length + 4);
          expect(cells.filter((column) => hidden.includes(column))).toEqual([]);
        }
        expect(rendered().at(-1)).toBe(39);
      };
      await check([2, 20]);
      await page.viewport(650, 700);
      await frames();
      await check([2, 5, 20]);
    }
  );

  it('follows a new width and a new gap without a scroll', async () => {
    mount(100);
    await scrollSideways(50 * 120);
    expect(rendered()).toEqual(range(48, 57));
    container.style.width = '360px';
    await frames();
    expect(rendered()).toEqual(range(48, 55));
    style.textContent = `[role='row'] { column-gap: 120px }`;
    await frames();
    expect(rendered()).toEqual(expect.arrayContaining(inView()));
    expect(misaligned()).toBeLessThan(0.1);
  });

  it.each(['ltr', 'rtl'] as const)('reaches every shown column with the keys, %s', async (dir) => {
    style.textContent = '.k3, .k4, .k29 { display: none }';
    container.dir = dir;
    mount(30);
    container.focus();
    const forward = dir === 'rtl' ? '{ArrowLeft}' : '{ArrowRight}';
    const back = dir === 'rtl' ? '{ArrowRight}' : '{ArrowLeft}';
    const reach = async (key: string): Promise<number> => {
      await userEvent.keyboard(key);
      const el = active()!;
      expect(el).not.toBeNull();
      const view = container.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(view.left - 1);
      expect(box.right).toBeLessThanOrEqual(view.left + container.clientWidth + 1);
      const column = Number(el.getAttribute('aria-colindex')) - 1;
      expect(el.textContent).toBe(`r0:${column}`);
      return column;
    };
    const shown = range(0, 29).filter((column) => column !== 3 && column !== 4);
    const walked: number[] = [];
    for (const _ of shown) walked.push(await reach(forward));
    expect(walked).toEqual(shown);
    expect(await reach('{Home}')).toBe(0);
    expect(await reach('{End}')).toBe(28);
    expect(await reach(back)).toBe(27);

    // The active cell stays, and is named, when the user scrolls away from it.
    await scrollSideways(0);
    expect(active()?.textContent).toBe('r0:27');
    expect(rendered(0)).toEqual([0, 1, 2, 5, 6, 7, 8, 27]);
    expect(rendered(1)).toEqual([0, 1, 2, 5, 6, 7, 8]);
    await userEvent.keyboard('{ArrowDown}');
    expect(active()?.textContent).toBe('r1:27');
  });

  it('keeps a cell with focus and what was typed in it', async () => {
    mount(50, {
      columns: columnsOf(50, { 1: { cell: () => html`<input aria-label="Note" value="" />` } }),
    });
    const input = cellAt(0, 1)!.querySelector('input')!;
    await userEvent.click(input);
    await userEvent.keyboard('draft');
    await scrollSideways(3000);
    expect(rendered(1)).toEqual(range(23, 32));
    expect(rendered(0)).toEqual([1, ...range(23, 32)]);
    expect(document.activeElement).toBe(input);
    await userEvent.keyboard('ed');
    expect(input.value).toBe('drafted');

    // Escape makes that column the active one, by its number and not by its place in the row. The
    // typing has brought the field back into view.
    await scrollSideways(3000);
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(container);
    expect(active()?.getAttribute('aria-colindex')).toBe('2');
  });

  it('keeps an open editor and the value chosen in it, also in a shadow root', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    host.attachShadow({ mode: 'open' }).append(container);
    const onEditCommit = vi.fn();
    const list = mount(50, { columns: columnsOf(50, { 1: { edit: EDIT } }), onEditCommit });
    list.beginEdit('k1');
    const editor = container.querySelector('select')!;
    editor.value = 'c';
    await scrollSideways(3000);
    expect(container.scrollLeft).toBe(3000);
    expect(rendered(0)).toEqual([1, ...range(23, 32)]);
    expect(container.querySelector('select')).toBe(editor);
    expect(host.shadowRoot!.activeElement).toBe(editor);
    expect(editor.value).toBe('c');
    await userEvent.keyboard('{Enter}');
    expect(onEditCommit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ columnKey: 'k1', rank: 0, value: 'c' })
    );
  });

  it('edits a cell by its column: one out of view from code, one in view by a double-click', async () => {
    const edit = { edit: EDIT };
    const list = mount(50, { columns: columnsOf(50, { 25: edit, 40: edit }) });
    list.beginEdit('k40');
    expect(cellAt(0, 40)!.querySelector('select')).toBe(document.activeElement);
    list.cancelEdit();
    await scrollSideways(3000);
    await userEvent.dblClick(cellAt(2, 25)!);
    expect(list.editing).toEqual({ columnKey: 'k25', rank: 2 });
  });

  it('always renders the checkbox column, whose boxes go on selecting', async () => {
    const list = mount(50, {
      multiselectable: true,
      rowLabel: (row) => row.id,
      selectionColumn: true,
    });
    await scrollSideways(40 + 3000); // the checkboxes are 40px wide
    expect(rendered(3)).toEqual([0, ...range(24, 33)]);
    expect(misaligned()).toBeLessThan(0.1);
    cellAt(3, 0)!.querySelector('input')!.click();
    expect(list.selectedRanks).toEqual([3]);
  });

  it('gives focus back to a control out of view when the table is built again', async () => {
    defineTable();
    const element = document.createElement('sb-table') as TableElement<Row>;
    const columns = columnsOf(50, { 1: { cell: () => html`<button>Open</button>` } });
    Object.assign(element, {
      caption: 'Rows',
      columns,
      gridTemplateColumns: 'repeat(50, 120px)',
      rowHeight: ROW_HEIGHT,
      rowId: (row: Row) => row.id,
      rows: ROWS,
    });
    element.style.cssText = 'height: 200px; width: 600px';
    document.body.append(element);
    await element.updateComplete;
    const grid = element.querySelector<HTMLElement>('[role="grid"]')!;
    cellAt(2, 1, element)!.querySelector('button')!.focus();
    await frames();
    grid.scrollLeft = 3000;
    await frames();
    element.columns = columns.slice(0, 49);
    await element.updateComplete;
    await frames();
    expect(document.activeElement?.textContent).toBe('Open');
    expect(document.activeElement).toBe(cellAt(2, 1, element)!.querySelector('button'));
  });
});

describe('a grid that renders every column', () => {
  it('is one whose columns fit, and a cell keeps its focus when they no longer do', async () => {
    mount(5, { columns: columnsOf(5, { 0: { cell: () => html`<button>Open</button>` } }) });
    expect(rendered()).toEqual(range(0, 5));
    expect(cellAt(0, 4)!.style.gridColumn).toBe('');
    const button = cellAt(0, 0)!.querySelector('button')!;
    button.focus();
    container.style.width = '130px';
    await frames();
    expect(rendered()).toEqual(range(0, 4));
    expect(document.activeElement).toBe(button);
    container.style.width = '600px';
    await frames();
    expect(rendered()).toEqual(range(0, 5));
    expect(cellAt(0, 4)!.style.gridColumn).toBe('');
    expect(document.activeElement).toBe(button);
  });

  it('is one whose rows grow with their text, until they have one height', () => {
    enableGrowingRows();
    const list = mount(50, { rowHeight: 'auto' });
    expect(rendered()).toEqual(range(0, 50));
    list.setRowHeight(ROW_HEIGHT);
    expect(rendered()).toEqual(range(0, 7));
    list.setRowHeight('auto');
    expect(rendered()).toEqual(range(0, 50));
  });
});
