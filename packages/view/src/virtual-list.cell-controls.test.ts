// Controls rendered inside grid cells: the grid stays one Tab stop, Enter/F2 and Escape go into and
// out of a cell, and a focused control never ends up acting on another row.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { html } from 'lit-html';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { type VirtualListColumn, type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
  title: string;
}

const ROW_H = 24;

/** A control whose focusable part is in its shadow root, rendered after it is connected. */
class ShadowControl extends HTMLElement {
  connectedCallback(): void {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: 'open' });
    queueMicrotask(() => root.append(document.createElement('input')));
  }
}
customElements.define('x-cell-shadow-control', ShadowControl);

/** A custom element whose only control is a button in its shadow root. */
class ShadowButton extends HTMLElement {
  connectedCallback(): void {
    if (this.shadowRoot) return;
    this.attachShadow({ mode: 'open' }).innerHTML = '<button>Shadow</button>';
  }
}
customElements.define('x-cell-shadow-button', ShadowButton);

const clicked = vi.fn<(id: string) => void>();

const columns: VirtualListColumn<Row>[] = [
  { key: 'id', cell: (r) => r.id },
  {
    key: 'title',
    cell: (r) =>
      html`<input class="name" aria-label="Name" .value=${r.title} />
        <button class="done" @click=${() => clicked(r.id)}>Done</button>
        <a href="#x">Open</a>`,
  },
  { key: 'shadow', cell: () => html`<x-cell-shadow-control></x-cell-shadow-control>` },
];

let before: HTMLInputElement;
let container: HTMLElement;
let after: HTMLInputElement;
let list: VirtualList<Row> | undefined;

const mkRows = (n: number, from = 0): Row[] =>
  Array.from({ length: n }, (_, i) => ({ id: `t${from + i}`, title: `Task ${from + i}` }));

const reset = (rows: Row[]): ProjectionDelta<Row> => ({
  kind: 'reset',
  result: { rows, start: 0, count: rows.length },
});

function mount(
  rows: Row[],
  opts: Partial<Parameters<typeof createVirtualList<Row>>[0]> = {}
): VirtualList<Row> {
  list = createVirtualList<Row>({
    columns,
    container,
    overscan: 1,
    rowHeight: ROW_H,
    rowId: (r) => r.id,
    multiselectable: true,
    ...opts,
  });
  list.apply(reset(rows));
  return list;
}

function at<T extends HTMLElement>(rank: number, selector: string): T {
  const el = container.querySelector<T>(`[data-rowindex="${rank}"] ${selector}`);
  if (!el) throw new Error(`no ${selector} in row ${rank}`);
  return el;
}

const activeDescendant = (): Element | null =>
  document.getElementById(container.getAttribute('aria-activedescendant') ?? '');

/** Lets the mutation observer's microtask run, and those it follows or queues. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await null;
};

const send = (target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...init });
  target.dispatchEvent(e);
  return e;
};

/** Put focus in the first control of the cursor row's second cell, by keyboard. */
async function enterTitleCell(): Promise<void> {
  container.focus();
  await userEvent.keyboard('{ArrowRight}{ArrowRight}{Enter}');
}

beforeEach(() => {
  before = document.createElement('input');
  after = document.createElement('input');
  container = document.createElement('div');
  container.setAttribute('aria-label', 'Tasks');
  container.style.height = `${ROW_H * 5}px`; // the header and four rows
  document.body.append(before, container, after);
});

afterEach(() => {
  list?.dispose();
  list = undefined;
  for (const el of [before, container, after]) el.remove();
  clicked.mockClear();
});

describe('VirtualList cell controls: back to the grid', () => {
  // An active descendant that never changed says nothing in VoiceOver when focus returns (#457).
  it('names the active cell anew once the grid has focus again', async () => {
    mount(mkRows(10));
    await settle();
    await enterTitleCell();
    const cell = activeDescendant();
    expect(cell?.contains(document.activeElement)).toBe(true);
    let atFocus: string | null | undefined;
    const look = (): void => {
      atFocus = container.getAttribute('aria-activedescendant');
    };
    container.addEventListener('focus', look, true);
    await userEvent.keyboard('{Escape}');
    container.removeEventListener('focus', look, true);
    expect(document.activeElement).toBe(container);
    expect(atFocus).toBeNull();
    expect(activeDescendant()).toBe(cell);
  });
});

describe('VirtualList cell controls: one Tab stop', () => {
  it('Tab goes into the grid and out of it in one press each, in both directions', async () => {
    mount(mkRows(10));
    await settle();
    before.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(container);
    await userEvent.tab();
    expect(document.activeElement).toBe(after);
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(container);
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(before);
  });

  it('keeps it so for rows that scroll in and for a control that sets its own tabindex later', async () => {
    mount(mkRows(50));
    container.scrollTop = ROW_H * 20;
    container.dispatchEvent(new Event('scroll'));
    await settle();
    at(20, '.done').tabIndex = 0;
    await settle();
    before.focus();
    await userEvent.tab();
    await userEvent.tab();
    expect(document.activeElement).toBe(after);
  });
});

describe('VirtualList cell controls: entering and leaving a cell', () => {
  it('Enter goes to the first control, Tab through the cell and then out of the grid', async () => {
    const onRowActivate = vi.fn();
    mount(mkRows(10), {
      columns: [
        {
          key: 'title',
          cell: () => html`<input class="one" /><input class="two" />`,
        },
      ],
      onRowActivate,
    });
    container.focus();
    await userEvent.keyboard('{ArrowDown}{ArrowRight}{Enter}');
    expect(document.activeElement).toBe(at(1, '.one'));
    await userEvent.tab();
    expect(document.activeElement).toBe(at(1, '.two'));
    await userEvent.tab();
    expect(document.activeElement).toBe(after);
    expect(onRowActivate).not.toHaveBeenCalled();
    // The cell went back out of the Tab order.
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(container);
  });

  it.each(['Escape', 'F2'])('%s returns to the grid on the same cell', async (key) => {
    const grid = mount(mkRows(10));
    await enterTitleCell();
    expect(document.activeElement).toBe(at(0, '.name'));
    await userEvent.keyboard(`{${key}}`);
    expect(document.activeElement).toBe(container);
    expect(activeDescendant()).toBe(at(0, '.cell.title'));
    await userEvent.keyboard('{ArrowDown}');
    expect(grid.selectedRank).toBe(1);
  });

  it('reaches a control inside a shadow root', async () => {
    mount(mkRows(3));
    await settle();
    container.focus();
    await userEvent.keyboard('{ArrowRight}{End}{F2}');
    const control = at(0, 'x-cell-shadow-control');
    expect(document.activeElement).toBe(control);
    expect(control.shadowRoot?.activeElement?.localName).toBe('input');
  });

  it('Escape after a click into another row moves the cursor there and keeps the selection', async () => {
    const grid = mount(mkRows(10));
    grid.toggleSelection(0);
    await settle();
    await userEvent.click(at(2, '.name'));
    expect(grid.selectedRank).toBe(0);
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(container);
    expect(activeDescendant()).toBe(at(2, '.cell.title'));
    expect(grid.selectedRanks).toEqual([0]);
  });

  it('a held Enter does not press the button it moved to', async () => {
    mount(mkRows(3), {
      columns: [
        {
          key: 'done',
          cell: (r) => html`<button class="done" @click=${() => clicked(r.id)}>Done</button>`,
        },
      ],
    });
    container.focus();
    await userEvent.keyboard('{ArrowRight}{Enter}');
    const button = at(0, 'button');
    expect(document.activeElement).toBe(button);
    expect(send(button, 'Enter', { repeat: true }).defaultPrevented).toBe(true);
    await userEvent.keyboard('{Enter}');
    expect(clicked).toHaveBeenCalledExactlyOnceWith('t0');
  });

  it('a held Escape leaves the cell and does not go on to clear the selection', async () => {
    const grid = mount(mkRows(3));
    grid.toggleSelection(0);
    await enterTitleCell();
    send(at(0, '.name'), 'Escape');
    expect(document.activeElement).toBe(container);
    send(container, 'Escape', { repeat: true });
    expect(grid.selectedRanks).toEqual([0]);
  });

  it('leaves Escape to a control that took it, and to an open popover', async () => {
    const popover = document.createElement('div');
    popover.popover = 'auto';
    popover.textContent = 'menu';
    document.body.append(popover);
    try {
      mount(mkRows(3));
      await enterTitleCell();
      const input = at(0, '.name');
      input.addEventListener('keydown', (e) => e.preventDefault(), { once: true });
      await userEvent.keyboard('{Escape}');
      expect(document.activeElement).toBe(input);

      popover.showPopover();
      await userEvent.keyboard('{Escape}');
      expect(popover.matches(':popover-open')).toBe(false);
      expect(document.activeElement).toBe(input);
      await userEvent.keyboard('{Escape}');
      expect(document.activeElement).toBe(container);
    } finally {
      popover.remove();
    }
  });

  it('in an editable cell with a control, Enter goes to the control and F2 opens the editor', async () => {
    const grid = mount(mkRows(3), {
      columns: [
        {
          key: 'title',
          cell: () => html`<input class="name" />`,
          edit: { options: [{ label: 'A', value: 'a' }], value: () => 'a' },
        },
      ],
    });
    await settle();
    container.focus();
    await userEvent.keyboard('{ArrowRight}{Enter}');
    expect(document.activeElement).toBe(at(0, '.name'));
    await userEvent.keyboard('{Escape}{F2}');
    expect(grid.editing).toEqual({ columnKey: 'title', rank: 0 });
    expect(document.activeElement).toBe(at(0, 'select'));
  });

  it('a control the application gave tabindex="-1" is not entered: Enter opens the row', async () => {
    const onRowActivate = vi.fn();
    mount(mkRows(3), {
      columns: [{ key: 'title', cell: () => html`<button tabindex="-1">Copy</button>` }],
      onRowActivate,
    });
    container.focus();
    await userEvent.keyboard('{ArrowRight}{Enter}');
    expect(document.activeElement).toBe(container);
    expect(onRowActivate).toHaveBeenCalledTimes(1);
  });
});

describe('VirtualList cell controls: a mouse press belongs to the control', () => {
  const controlColumns: VirtualListColumn<Row>[] = [
    { key: 'id', cell: (r) => r.id },
    {
      key: 'title',
      cell: (r) =>
        html`<button @click=${() => clicked(r.id)}><span>Done</span></button>
          <a href="#x">Open</a>
          <label><input type="checkbox" /> Keep</label>
          <details><summary>More</summary></details>
          <span role="button" @click=${() => clicked(r.id)}>Custom</span>
          <x-cell-shadow-button></x-cell-shadow-button>
          <span role="img" aria-label="Flag">!</span>`,
    },
  ];

  it.each(['button', 'button span', 'a', 'label', 'summary', '[role="button"]', 'shadow'])(
    'a click on %s neither selects nor activates the row',
    async (selector) => {
      const onRowActivate = vi.fn();
      const grid = mount(mkRows(3), { columns: controlColumns, onRowActivate });
      const target =
        selector === 'shadow'
          ? at(2, 'x-cell-shadow-button').shadowRoot!.querySelector('button')!
          : at(2, selector);
      await userEvent.click(target);
      expect(onRowActivate).not.toHaveBeenCalled();
      expect(grid.selectedRank).toBe(0);
    }
  );

  it('the control still runs, and text beside it still opens the row', async () => {
    const onRowActivate = vi.fn();
    const grid = mount(mkRows(3), { columns: controlColumns, onRowActivate });
    await userEvent.click(at(1, 'button'));
    expect(clicked).toHaveBeenCalledExactlyOnceWith('t1');
    await userEvent.click(at(2, '[role="img"]'));
    expect(onRowActivate).toHaveBeenCalledExactlyOnceWith(2, expect.anything());
    expect(grid.selectedRank).toBe(2);
  });

  it.each(['{Enter}', ' '])('the click that "%s" sends stays with the button', async (key) => {
    const onRowActivate = vi.fn();
    const grid = mount(mkRows(3), { columns: controlColumns, onRowActivate });
    at(2, 'button').focus();
    await userEvent.keyboard(key);
    expect(clicked).toHaveBeenCalledExactlyOnceWith('t2');
    expect(onRowActivate).not.toHaveBeenCalled();
    expect(grid.selectedRank).toBe(0);
  });

  it('the clicks a label sends stay with its control', () => {
    const onRowActivate = vi.fn();
    const grid = mount(mkRows(3), { columns: controlColumns, onRowActivate });
    at(2, 'label').click();
    expect(at<HTMLInputElement>(2, 'input').checked).toBe(true);
    expect(onRowActivate).not.toHaveBeenCalled();
    expect(grid.selectedRank).toBe(0);
  });

  it('a double-click on a control in an editable cell does not open the editor', async () => {
    const grid = mount(mkRows(3), {
      columns: [
        {
          key: 'title',
          cell: () => html`<button>Copy</button>`,
          edit: { options: [{ label: 'A', value: 'a' }], value: () => 'a' },
        },
      ],
    });
    await userEvent.dblClick(at(1, 'button'));
    expect(grid.editing).toBeNull();
    expect(grid.selectedRank).toBe(0);
  });
});

describe('VirtualList cell controls: a focused control stays with its row', () => {
  it('gives focus back to the grid when its row scrolls out, after the control saw the blur', async () => {
    mount(mkRows(100));
    await enterTitleCell();
    const input = at<HTMLInputElement>(0, '.name');
    let rowAtBlur: string | undefined;
    input.addEventListener('blur', () => {
      rowAtBlur = input.closest<HTMLElement>('[data-rowindex]')?.dataset.rowindex;
    });
    container.scrollTop = ROW_H * 50;
    container.dispatchEvent(new Event('scroll'));
    expect(rowAtBlur).toBe('0');
    expect(document.activeElement).toBe(container);
    expect(container.scrollTop).toBe(ROW_H * 50);
  });

  it.each([
    ['a row is inserted above it', (rows: Row[]) => [{ id: 'new', title: 'New' }, ...rows]],
    ['its row is removed', (rows: Row[]) => rows.slice(1)],
    ['the rows are reordered', (rows: Row[]) => [...rows].reverse()],
  ])('gives focus back to the grid when %s', async (_what, change) => {
    const rows = mkRows(4);
    for (const rowId of [(r: Row): string => r.id, undefined]) {
      const grid = mount(rows, rowId ? { rowId } : { rowId: undefined! });
      await enterTitleCell();
      expect(document.activeElement).toBe(at(0, '.name'));
      grid.apply(reset(change(rows)));
      expect(document.activeElement).toBe(container);
      grid.dispose();
      list = undefined;
    }
  });

  it('keeps focus and typed text through an edit of its row and a small scroll', async () => {
    const rows = mkRows(40);
    const grid = mount(rows);
    await enterTitleCell();
    const input = at<HTMLInputElement>(0, '.name');
    await userEvent.keyboard('!');
    const typed = input.value;
    expect(typed).toContain('!');
    // Part of a fifth row comes into view, so the pool grows by a host.
    container.scrollTop = ROW_H / 2;
    container.dispatchEvent(new Event('scroll'));
    const changes = [{ pos: 0, row: { ...rows[0]! } }];
    grid.apply({ kind: 'patch', changes, count: rows.length });
    expect(document.activeElement).toBe(input);
    expect(input.closest('[data-rowindex="0"]')).not.toBeNull();
    expect(input.value).toBe(typed);
  });

  it.each([
    ['removed', html`Finished`],
    ['disabled', html`<button class="done" disabled>Done</button>`],
  ])('gives focus back to the grid when the focused control is %s', async (_what, next) => {
    const rows = mkRows(3);
    const grid = mount(rows, {
      columns: [
        {
          key: 'title',
          cell: (r) => (r.title === 'next' ? next : html`<button class="done">Done</button>`),
        },
      ],
    });
    container.focus();
    await userEvent.keyboard('{ArrowRight}{Enter}');
    expect(document.activeElement).toBe(at(0, '.done'));
    const changes = [{ pos: 0, row: { ...rows[0]!, title: 'next' } }];
    grid.apply({ kind: 'patch', changes, count: rows.length });
    await settle();
    expect(document.activeElement).toBe(container);
    expect(activeDescendant()).toBe(at(0, '.cell.title'));
  });

  it('does not take focus back when the control is removed because the user left it', async () => {
    const rows = mkRows(3);
    const grid = mount(rows);
    await enterTitleCell();
    at(0, '.name').addEventListener('blur', () => {
      grid.apply({ kind: 'patch', changes: [{ pos: 0, row: null }], count: rows.length });
    });
    await userEvent.click(after);
    await settle();
    expect(document.activeElement).toBe(after);
  });
});
