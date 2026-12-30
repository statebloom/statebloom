// Pinned columns: which stick, when, and that the keys and the browser keep what the user is on clear of them.
// What they look like is in `virtual-list-pinned-columns.browser.test.ts`.
import { html } from 'lit-html';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { capture } from './diagnostics.js';
import { enableGrowingRows } from './growing-rows.js';
import { defineTable, type TableElement } from './table-element.js';
import { defineVirtualList, type VirtualListElement } from './virtual-list-element.js';
import { type VirtualListColumn, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
}
type Grid = TableElement<Row> | VirtualListElement<Row>;

const ROWS: readonly Row[] = Array.from({ length: 100 }, (_, i) => ({ id: `r${i}` }));

/** `count` columns, of which those in `pinned` are pinned. */
const columnsOf = (
  count: number,
  pinned: readonly number[],
  extra: Readonly<Record<number, Partial<VirtualListColumn<Row>>>> = {}
): VirtualListColumn<Row>[] =>
  Array.from({ length: count }, (_, i) => ({
    cell: (row: Row) => `${row.id}:${i}`,
    header: `H${i}`,
    key: `k${i}`,
    pinned: pinned.includes(i),
    sortable: true,
    ...extra[i],
  }));

/** A grid 600px wide with columns of 120px. */
async function mount(options: Partial<TableElement<Row>>, tag = 'sb-table'): Promise<Grid> {
  const element = document.createElement(tag) as Grid;
  element.style.cssText = 'height: 200px; width: 600px';
  Object.assign(element, {
    caption: 'Rows',
    gridTemplateColumns: `repeat(${options.columns!.length}, 120px)`,
    label: 'Rows',
    rowHeight: 24,
    rowId: (row: Row) => row.id,
    rows: ROWS,
    ...options,
  });
  document.body.append(element);
  await element.updateComplete;
  await frames();
  return element;
}

const frames = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
};
const gridOf = (element: Element): HTMLElement => element.querySelector('[role="grid"]')!;
const headers = (element: Element): HTMLElement[] => [
  ...element.querySelectorAll<HTMLElement>('[role="columnheader"]'),
];
const cellAt = (element: Element, rank: number, column: number): HTMLElement | null =>
  element.querySelector(`[data-rowindex="${rank}"] > [aria-colindex="${column + 1}"]`);
const rendered = (element: Element, rank = 0): number[] =>
  [...element.querySelector(`[data-rowindex="${rank}"]`)!.children].map(
    (el) => Number(el.getAttribute('aria-colindex')) - 1
  );
/** The columns whose header sticks. */
const sticking = (element: Element): number[] =>
  headers(element).flatMap((el, i) => (getComputedStyle(el).position === 'sticky' ? [i] : []));
const scrollSideways = async (element: Element, distance: number): Promise<void> => {
  const grid = gridOf(element);
  grid.scrollLeft = getComputedStyle(grid).direction === 'rtl' ? -distance : distance;
  await frames();
};
/** How far `el` is from the start edge of the grid. */
function fromStart(element: Element, el: Element): number {
  const grid = gridOf(element);
  const view = grid.getBoundingClientRect();
  const { left, right } = el.getBoundingClientRect();
  return getComputedStyle(grid).direction === 'rtl'
    ? view.left + grid.clientWidth - right
    : left - view.left;
}
/** `el` lies wholly between the pinned columns, which are `covered` wide, and the end edge. */
function expectClear(element: Element, el: Element, covered: number): void {
  const start = fromStart(element, el);
  expect(start).toBeGreaterThan(covered - 1);
  expect(start + el.getBoundingClientRect().width).toBeLessThan(gridOf(element).clientWidth + 1);
}

let events: ReturnType<typeof capture>;
const reports = (): string[] =>
  events.events.filter(({ code }) => code === 'SB413').map(({ message }) => message);
let style: HTMLStyleElement;

beforeAll(() => {
  defineTable();
  defineVirtualList();
});
beforeEach(async () => {
  await page.viewport(1000, 700);
  events = capture();
  style = document.createElement('style');
  document.head.append(style);
});
afterEach(() => {
  events.stop();
  style.remove();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('dir');
  document.documentElement.style.removeProperty('font-size');
});

describe.each(['ltr', 'rtl'] as const)('pinned columns, %s', (dir) => {
  beforeEach(() => {
    document.documentElement.dir = dir;
  });

  it.each(['sb-table', 'sb-virtual-list'])(
    'stay rendered and in view in <%s>, in the header and the rows',
    async (tag) => {
      const element = await mount({ columns: columnsOf(40, [0, 1]) }, tag);
      expect(sticking(element)).toEqual([0, 1]);
      for (const distance of [0, 60, 2400, 40 * 120]) {
        await scrollSideways(element, distance);
        expect(rendered(element, 1).slice(0, 2)).toEqual([0, 1]);
        for (const [column, start] of [
          [0, 0],
          [1, 120],
        ] as const) {
          for (const el of [headers(element)[column]!, cellAt(element, 1, column)!]) {
            expect(Math.abs(fromStart(element, el) - start)).toBeLessThanOrEqual(1);
          }
        }
      }
      // The rows render no column that only the pinned ones cover, but for the two on each side.
      await scrollSideways(element, 20 * 120);
      expect(rendered(element, 1)).toEqual([0, 1, 20, 21, 22, 23, 24, 25, 26]);
      expect(gridOf(element).getAttribute('aria-colcount')).toBe('40');
      expect(reports()).toEqual([]);
    }
  );

  it('never lie over the active cell or the header that the keys go to', async () => {
    const count = 10;
    const element = await mount({ columns: columnsOf(count, [0, 1]) });
    const grid = gridOf(element);
    const active = () => document.getElementById(grid.getAttribute('aria-activedescendant')!)!;
    const [forward, back] =
      dir === 'rtl' ? ['{ArrowLeft}', '{ArrowRight}'] : ['{ArrowRight}', '{ArrowLeft}'];
    const walk = async (): Promise<void> => {
      for (let column = 1; column < count; column++) {
        await userEvent.keyboard(forward);
        expect(active().getAttribute('aria-colindex')).toBe(String(column + 1));
        if (column > 1) expectClear(element, active(), 240);
      }
      for (let column = count - 2; column >= 0; column--) {
        await userEvent.keyboard(back);
        expect(active().getAttribute('aria-colindex')).toBe(String(column + 1));
        if (column > 1) expectClear(element, active(), 240);
        else expect(Math.abs(fromStart(element, active()) - column * 120)).toBeLessThanOrEqual(1);
      }
    };
    grid.focus();
    await userEvent.keyboard(forward);
    await walk();
    await userEvent.keyboard('{ArrowUp}'); // the headers
    await walk();
  });

  it('show the start of an active cell that is wider than the room beside them', async () => {
    const element = await mount({
      columns: columnsOf(5, [0]),
      gridTemplateColumns: '200px 100px 500px 500px 100px',
    });
    gridOf(element).focus();
    const [forward, back] =
      dir === 'rtl' ? ['{ArrowLeft}', '{ArrowRight}'] : ['{ArrowRight}', '{ArrowLeft}'];
    await userEvent.keyboard(`${forward}${forward}${forward}`);
    expect(fromStart(element, cellAt(element, 0, 2)!)).toBeCloseTo(200, 0);
    await userEvent.keyboard(`${forward}${forward}${back}`);
    expect(fromStart(element, cellAt(element, 0, 3)!)).toBeCloseTo(200, 0);
  });

  it('leave a control in view that gets focus, and do not scroll the grid for one of their own', async () => {
    const button = { cell: () => html`<button>Go</button>` };
    const element = await mount({ columns: columnsOf(20, [0, 1], { 1: button, 9: button }) });
    // Under the pinned columns: the browser scrolls it out from there.
    await scrollSideways(element, 9 * 120 - 60);
    cellAt(element, 1, 9)!.querySelector('button')!.focus();
    await frames();
    expectClear(element, document.activeElement!, 240);
    const { scrollLeft } = gridOf(element);
    const own = cellAt(element, 1, 1)!.querySelector('button')!;
    // With the keys. `virtual-list-pinned-columns.browser.test.ts` has the mouse, for which `userEvent` scrolls itself.
    gridOf(element).focus();
    const [forward, back] =
      dir === 'rtl' ? ['{ArrowLeft}', '{ArrowRight}'] : ['{ArrowRight}', '{ArrowLeft}'];
    await userEvent.keyboard(`{ArrowDown}${forward}${forward}${back}${forward}{Enter}`);
    expect(document.activeElement).toBe(own);
    await frames();
    expect(gridOf(element).scrollLeft).toBe(scrollLeft);
    // Nor when the grid is built again.
    element.columns = columnsOf(19, [0, 1], { 1: button, 9: button });
    await element.updateComplete;
    await frames();
    expect(document.activeElement).toBe(cellAt(element, 1, 1)!.querySelector('button'));
    expect(gridOf(element).scrollLeft).toBe(scrollLeft);
    // The room is kept free again for the next one.
    await scrollSideways(element, 9 * 120 - 60);
    cellAt(element, 1, 9)!.querySelector('button')!.focus();
    await frames();
    expectClear(element, document.activeElement!, 240);
  });

  it('do not scroll the grid when their own cell is edited', async () => {
    const edit = { options: [{ label: 'A', value: 'a' }], value: () => 'a' };
    const element = await mount({ columns: columnsOf(20, [0, 1], { 1: { edit } }) });
    const forward = dir === 'rtl' ? '{ArrowLeft}' : '{ArrowRight}';
    gridOf(element).focus();
    await userEvent.keyboard(forward + forward);
    await scrollSideways(element, 700);
    const { scrollLeft } = gridOf(element);
    await userEvent.keyboard('{F2}');
    await frames();
    expect(document.activeElement).toBe(cellAt(element, 0, 1)!.querySelector('select'));
    expect(gridOf(element).scrollLeft).toBe(scrollLeft);
  });
});

describe('the room of pinned columns', () => {
  it('is half of the grid: with less they scroll with the rest, and stick again when it is back', async () => {
    const element = await mount({ columns: columnsOf(20, [0, 1]) });
    await scrollSideways(element, 1000);
    expect(sticking(element)).toEqual([0, 1]);
    element.style.width = '480px';
    await frames();
    expect(sticking(element)).toEqual([0, 1]);
    element.style.width = '479px';
    await frames();
    expect(sticking(element)).toEqual([]);
    expect(getComputedStyle(cellAt(element, 0, 9)!).position).toBe('static');
    expect(cellAt(element, 0, 0)).toBeNull();
    expect(fromStart(element, headers(element)[0]!)).toBeLessThan(-900);
    element.style.width = '600px';
    await frames();
    expect(sticking(element)).toEqual([0, 1]);
    expect(cellAt(element, 0, 0)).not.toBeNull();
  });

  it('ends at 320 px, which is 1280 px at 400% zoom, where every cell can still be reached', async () => {
    const element = await mount({ columns: columnsOf(8, [0, 1]) });
    element.style.width = '100%';
    await frames();
    expect(sticking(element)).toEqual([]); // eight columns fit 1000px
    await page.viewport(320, 256);
    await frames();
    expect(sticking(element)).toEqual([]);
    gridOf(element).focus();
    for (let column = 0; column < 8; column++) {
      await userEvent.keyboard('{ArrowRight}');
      expectClear(element, cellAt(element, 0, column)!, 0);
    }
  });

  it('counts only the columns that CSS shows', async () => {
    style.textContent = '@media (max-width: 900px) { .k1 { display: none } }';
    const element = await mount({ columns: columnsOf(20, [0, 1]) });
    element.style.width = '400px';
    await frames();
    expect(sticking(element)).toEqual([]);
    await page.viewport(800, 700);
    await frames();
    expect(sticking(element)).toContain(0);
    await scrollSideways(element, 1000);
    expect(rendered(element)[0]).toBe(0);
    expect(rendered(element)).not.toContain(1);
    expect(fromStart(element, cellAt(element, 0, 0)!)).toBeCloseTo(0, 0);
  });

  it('brings the active cell out from under columns that stick again', async () => {
    const element = await mount({ columns: columnsOf(20, [0, 1]) });
    element.style.width = '400px';
    await frames();
    gridOf(element).focus();
    await userEvent.keyboard('{ArrowRight}{End}');
    await userEvent.keyboard('{ArrowLeft}'.repeat(9));
    expect(fromStart(element, cellAt(element, 0, 10)!)).toBeCloseTo(0, 0);
    element.style.width = '600px';
    await frames();
    expect(sticking(element)).toEqual([0, 1]);
    expectClear(element, cellAt(element, 0, 10)!, 240);
  });
});

describe('pinned columns with the other options of a grid', () => {
  it('keep the checkboxes with them, which go on selecting', async () => {
    style.textContent = '[role="gridcell"] { padding: 4px }';
    const element = await mount({
      columns: columnsOf(20, [0]),
      multiselectable: true,
      rowLabel: (row: Row) => row.id,
      selectionColumn: true,
    });
    expect(sticking(element)).toEqual([0, 1]);
    await scrollSideways(element, 1200);
    const box = cellAt(element, 2, 0)!.querySelector('input')!;
    expect(fromStart(element, box.closest('[role="gridcell"]')!)).toBeCloseTo(0, 0);
    expect(cellAt(element, 2, 0)!.style.padding).toBe('0px');
    await userEvent.click(box);
    expect(element.selection).toEqual(['r2']);
    // Without room they are an ordinary column again, still as high as the row.
    element.style.width = '300px';
    await frames();
    expect(sticking(element)).toEqual([]);
    expect(cellAt(element, 2, 0)!.offsetHeight).toBe(24);
  });

  it('do not take the checkboxes along without a pinned column', async () => {
    const element = await mount({
      columns: columnsOf(20, []),
      multiselectable: true,
      rowLabel: (row: Row) => row.id,
      selectionColumn: true,
    });
    expect(sticking(element)).toEqual([]);
  });

  it('stick in rows that grow with their text', async () => {
    enableGrowingRows();
    const element = await mount({
      columns: columnsOf(20, [0], { 5: { cell: () => 'one two three four five six seven' } }),
      rowHeight: 'auto',
    });
    await scrollSideways(element, 600);
    expect(rendered(element)).toHaveLength(20);
    const cell = cellAt(element, 0, 0)!;
    expect(fromStart(element, cell)).toBeCloseTo(0, 0);
    expect(cell.offsetHeight).toBe(cell.parentElement!.offsetHeight);
    expect(cell.offsetHeight).toBeGreaterThan(30);
  });

  it('change with the columns of an element', async () => {
    const element = await mount({ columns: columnsOf(20, []) });
    expect(sticking(element)).toEqual([]);
    element.columns = columnsOf(20, [0]);
    await element.updateComplete;
    await frames();
    expect(sticking(element)).toEqual([0]);
  });

  it('leave the container as it was', () => {
    const container = document.createElement('div');
    container.style.cssText = 'height: 200px; scroll-padding-inline-start: 7px; width: 600px';
    container.style.setProperty('--sb-virtual-list-columns', 'repeat(20, 120px)');
    document.body.append(container);
    const list = createVirtualList<Row>({
      columns: columnsOf(20, [0]),
      container,
      label: 'Rows',
      rowHeight: 24,
      rowId: (row) => row.id,
    });
    list.apply({ result: { count: 100, rows: [...ROWS], start: 0 }, kind: 'reset' });
    expect(container.style.scrollPaddingInlineStart).toBe('120px');
    list.dispose();
    expect(container.style.scrollPaddingInlineStart).toBe('7px');
  });
});

describe('a pinned column after one that is not pinned', () => {
  it.each(['sb-table', 'sb-virtual-list'])(
    'is reported once in <%s>, and the order stays',
    async (tag) => {
      const element = await mount({ columns: columnsOf(20, [0, 2]) }, tag);
      expect(sticking(element)).toEqual([0]);
      expect(headers(element).map((el) => el.textContent)).toEqual(
        columnsOf(20, []).map(({ header }) => header)
      );
      element.columns = columnsOf(19, [0, 2]);
      await element.updateComplete;
      expect(reports()).toHaveLength(1);
      expect(reports()[0]).toContain(`<${tag}>`);
      expect(reports()[0]).toContain('"k2"');
    }
  );
});
