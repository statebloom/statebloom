// Columns a consumer hides with CSS: the keyboard passes over them, in the rows and in the header
// row, and a grid whose focused column becomes hidden stays operable.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { html } from 'lit-html';
import { type TableColumn, type TableHandle, createTable } from './table.js';

interface Row {
  id: string;
  value: string;
}

const edit = {
  options: [
    { label: 'A', value: 'a' },
    { label: 'B', value: 'b' },
  ],
  value: (r: Row) => r.value,
};

/** `a`, `c`, `d` and `f` are hidden below 500px. */
const columns: TableColumn<Row>[] = [
  { key: 'a', header: 'A', cell: (r) => r.id, sortable: true, edit },
  { key: 'b', header: 'B', cell: (r) => r.id, sortable: true, edit },
  { key: 'c', header: 'C', cell: (r) => r.value, sortable: true, edit },
  { key: 'd', header: 'D', cell: () => html`<button>Open</button>`, sortable: true },
  { key: 'e', header: 'E', cell: (r) => r.id, sortable: true },
  { key: 'f', header: 'F', cell: (r) => r.id, sortable: true },
];

const NARROW = 320;
const WIDE = 900;

let style: HTMLStyleElement;
let container: HTMLElement;
let table: TableHandle<Row>;
const onEditCommit = vi.fn();
const onSortChange = vi.fn();

function mount(css = '@media (max-width: 500px) { .a, .c, .d, .f { display: none !important; } }') {
  style.textContent = css;
  table = createTable<Row>({
    caption: 'Tasks',
    columns,
    container,
    onEditCommit,
    onSortChange,
    rowHeight: 24,
    rowId: (r) => r.id,
  });
  const rows = Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, value: 'a' }));
  table.apply({ kind: 'reset', result: { rows, start: 0, count: rows.length } });
  container.focus();
}

/** The key of the column `aria-activedescendant` names a cell of, `row` for a row. */
function focused(): string | null {
  const el = document.getElementById(container.getAttribute('aria-activedescendant') ?? '');
  if (!el) return null;
  return el.getAttribute('role') === 'row' ? 'row' : (el.classList.item(1) ?? null);
}

/** Press `key` `times` times and list what had focus after each. */
async function walk(key: string, times: number): Promise<(string | null)[]> {
  const seen: (string | null)[] = [];
  for (let i = 0; i < times; i++) {
    await userEvent.keyboard(`{${key}}`);
    seen.push(focused());
  }
  return seen;
}

beforeEach(async () => {
  await page.viewport(NARROW, 600);
  style = document.createElement('style');
  container = document.createElement('div');
  container.style.height = '200px';
  document.head.append(style);
  document.body.append(container);
});

afterEach(() => {
  table.dispose();
  style.remove();
  container.remove();
  onEditCommit.mockClear();
  onSortChange.mockClear();
});

describe.each([
  ['display: none', 'display: none !important'],
  ['visibility: hidden', 'visibility: hidden'],
])('grid columns hidden with %s', (_what, rule) => {
  beforeEach(() => mount(`.a, .c, .d, .f { ${rule}; }`));

  it('Left/Right and Home/End in a row reach only shown cells', async () => {
    expect(await walk('ArrowRight', 3)).toEqual(['b', 'e', 'e']);
    expect(await walk('ArrowLeft', 3)).toEqual(['b', 'row', 'row']);
    await walk('ArrowRight', 1);
    expect(await walk('End', 1)).toEqual(['e']);
    expect(await walk('Home', 1)).toEqual(['b']);
    await userEvent.keyboard('{Control>}{End}{/Control}');
    expect(focused()).toBe('e');
    expect(table.list.selectedRank).toBe(4);
  });

  it('Left/Right and Home/End in the header row reach only shown headers', async () => {
    expect(await walk('ArrowUp', 1)).toEqual(['b']);
    expect(await walk('ArrowRight', 2)).toEqual(['e', 'e']);
    expect(await walk('ArrowLeft', 2)).toEqual(['b', 'b']);
    expect(await walk('End', 1)).toEqual(['e']);
    expect(await walk('Home', 1)).toEqual(['b']);
    await userEvent.keyboard('{Enter}');
    expect(onSortChange).toHaveBeenCalledExactlyOnceWith('b', 'ascending');
  });

  it('F2 on the row edits the first shown editable cell, and beginEdit skips a hidden one', async () => {
    table.list.beginEdit('c');
    expect(table.list.editing).toBeNull();
    await userEvent.keyboard('{F2}');
    expect(table.list.editing).toEqual({ columnKey: 'b', rank: 0 });
    expect(document.activeElement?.localName).toBe('select');
  });
});

it('keeps the row focus and takes every key when all columns are hidden', async () => {
  mount('.cell { display: none !important; }');
  expect(await walk('ArrowRight', 1)).toEqual(['row']);
  await userEvent.keyboard('{F2}');
  expect(table.list.editing).toBeNull();
  await userEvent.keyboard('{ArrowUp}{ArrowDown}');
  expect(table.list.selectedRank).toBe(1);
});

describe('a focused column that becomes hidden', () => {
  beforeEach(async () => {
    await page.viewport(WIDE, 600);
    mount();
  });

  it('hands the active cell to the nearest shown column', async () => {
    expect(await walk('ArrowRight', 4)).toEqual(['a', 'b', 'c', 'd']);
    await page.viewport(NARROW, 600);
    await expect.poll(focused).toBe('b');
    expect(container.querySelectorAll('[data-active-cell]')).toHaveLength(1);
    expect(await walk('ArrowRight', 1)).toEqual(['e']);
  });

  it('hands a focused header to the nearest shown one', async () => {
    await userEvent.keyboard('{ArrowUp}{End}');
    expect(focused()).toBe('f');
    await page.viewport(NARROW, 600);
    await expect.poll(focused).toBe('e');
    await userEvent.keyboard('{Enter}');
    expect(onSortChange).toHaveBeenCalledExactlyOnceWith('e', 'ascending');
  });

  it('commits an open editor and leaves the grid operable', async () => {
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{Enter}');
    expect(table.list.editing).toEqual({ columnKey: 'c', rank: 0 });
    container.querySelector('select')!.value = 'b';
    await page.viewport(NARROW, 600);
    await expect.poll(() => table.list.editing).toBeNull();
    expect(onEditCommit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ columnKey: 'c', rank: 0, value: 'b' })
    );
    await expect.poll(() => document.activeElement).toBe(container);
    await userEvent.keyboard('{ArrowDown}');
    expect(table.list.selectedRank).toBe(1);
    expect(focused()).toBe('b');
  });

  it("takes focus back from a cell's control", async () => {
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{Enter}');
    expect(document.activeElement?.localName).toBe('button');
    await page.viewport(NARROW, 600);
    await expect.poll(() => document.activeElement).toBe(container);
    expect(await walk('ArrowRight', 1)).toEqual(['e']);
  });

  it('is left at the next key when only its body cells are hidden', async () => {
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}');
    style.textContent = '[data-rowindex] > .c { display: none !important; }';
    await userEvent.keyboard('{F2}');
    expect(table.list.editing).toEqual({ columnKey: 'b', rank: 0 });
  });
});
