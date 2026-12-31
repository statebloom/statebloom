// The press filters by button and bounds the row rank against a real click target, so a
// right-click, a click in empty space below the last row, or a click on the container itself (the
// same target a scrollbar hit lands on) neither collapses the current multi-selection nor activates
// the last row. A press selects and activates only on pointerup: a mouse released off the row, or a
// touch or pen pan, never opens it.
import { html } from 'lit-html';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { type VirtualListColumn, type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
  title: string;
}

const columns: VirtualListColumn<Row>[] = [
  { key: 'id', cell: (r) => r.id },
  { key: 'title', cell: (r) => r.title },
];

const ROW_H = 20;
let container: HTMLElement;
// Undisposed instances leave their per-row effects and container listeners live for the rest of
// the file; disposing in afterEach keeps each test's VirtualList fully torn down.
let currentList: VirtualList<Row> | undefined;

function mount(opts: Partial<Parameters<typeof createVirtualList<Row>>[0]> = {}) {
  container = document.createElement('div');
  container.style.height = '100px';
  document.body.append(container);
  currentList = createVirtualList<Row>({
    container,
    rowHeight: ROW_H,
    columns,
    viewportHeight: 100,
    overscan: 2,
    multiselectable: true,
    ...opts,
  });
  return currentList;
}

function mkRows(start: number, n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({ id: `t${start + i}`, title: `Task ${start + i}` }));
}

const reset = (start: number, rows: Row[], count: number): ProjectionDelta<Row> => ({
  kind: 'reset',
  result: { rows, start, count },
});

/** The pooled row host element rendered for a given rank (the realistic pointer target). */
const rowHost = (rank: number): Element => {
  const el = container.querySelector(`[data-rowindex="${rank}"]`);
  if (!el) throw new Error(`no row host rendered for rank ${rank}`);
  return el;
};

/** A whole primary-button press released where it started. */
const pressAndRelease = (target: Element, init: PointerEventInit = {}): void => {
  for (const type of ['pointerdown', 'pointerup']) {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, ...init }));
  }
};

afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  container?.remove();
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
});

describe('VirtualList — a press ignores non-primary and off-row clicks', () => {
  it('a right-click (button !== 0) does not move the cursor, collapse selection, or activate', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));
    list.toggleSelection(1);
    list.toggleSelection(2);
    expect(list.selectedRanks).toEqual([1, 2]);

    pressAndRelease(rowHost(4), { clientY: 4 * ROW_H + 1, bubbles: true, button: 2 });

    expect(list.selectedRank).not.toBe(4);
    expect(list.selectedRanks).toEqual([1, 2]); // selection survives the right-click
    expect(activates).toHaveLength(0);
  });

  it('a click in the empty space below the last row does not activate the last row', () => {
    const activates: number[] = [];
    // Viewport (200) taller than the 3 rows' total content height (60), leaving empty space below.
    const list = mount({ viewportHeight: 200, onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 3), 3));
    list.toggleSelection(0);

    // Click well below the last row's band (row 2 ends at y=60).
    pressAndRelease(container, { clientY: 150, bubbles: true });

    expect(activates).toHaveLength(0);
    expect(list.selectedRanks).toEqual([0]); // selection untouched by the empty-space click
  });

  it('a click landing on the container itself (as a scrollbar click does) is ignored', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 8), 8));
    list.toggleSelection(3);

    // Native, overlay-less scrollbars deliver pointerdown with target === the scrollable element
    // itself, at whatever y the thumb/track click lands on — even a y matching a valid row.
    pressAndRelease(container, { clientY: 2 * ROW_H + 1, bubbles: true });

    expect(activates).toHaveLength(0);
    expect(list.selectedRanks).toEqual([3]);
  });
});

describe('VirtualList — events from controls inside a row stay with the control', () => {
  const editableColumns: VirtualListColumn<Row>[] = [
    { key: 'id', cell: (r) => r.id },
    {
      key: 'title',
      cell: (r) => r.title,
      edit: {
        value: (r) => r.title,
        options: [
          { label: 'Task 0', value: 'Task 0' },
          { label: 'Done', value: 'Done' },
        ],
      },
    },
  ];
  const inputColumns: VirtualListColumn<Row>[] = [
    { key: 'title', cell: (r) => html`<input class="rename" .value=${r.title} />` },
  ];
  const keydown = (target: Element, key: string, mods: Partial<KeyboardEventInit> = {}) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods });
    target.dispatchEvent(e);
    return e;
  };

  it('a press on the open inline editor neither activates the row nor closes the editor', () => {
    const activates: number[] = [];
    const list = mount({ columns: editableColumns, onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 4), 4));
    list.beginEdit(); // F2 on row 0
    const editor = container.querySelector('select.cell-editor');
    if (!editor) throw new Error('no inline editor rendered');

    pressAndRelease(editor, { bubbles: true, button: 0 });

    expect(activates).toEqual([]); //
    expect(list.editing).not.toBeNull(); //
  });

  it('keys typed into a cell <input> reach the input and leave the grid alone', () => {
    const selections: number[][] = [];
    const list = mount({
      columns: inputColumns,
      onSelectionChange: (ranks) => selections.push(ranks),
    });
    list.apply(reset(0, mkRows(0, 4), 4));
    list.selectIndex(1);
    const input = container.querySelector('input.rename');
    if (!input) throw new Error('no cell input rendered');

    for (const [key, mods] of [
      [' ', {}],
      ['a', { ctrlKey: true }],
      ['Home', {}],
      ['End', {}],
      ['ArrowDown', {}],
      ['Enter', {}],
    ] as const) {
      expect(keydown(input, key, mods).defaultPrevented).toBe(false); //
    }
    expect(selections).toEqual([]); // no toggle, no select-all
    expect(list.selectedRank).toBe(1); // no roving
  });

  it('a press on a cell <input> does not select or activate the row', () => {
    const activates: number[] = [];
    const list = mount({ columns: inputColumns, onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 4), 4));
    const input = container.querySelectorAll('input.rename')[2];
    if (!input) throw new Error('no cell input rendered');
    pressAndRelease(input, { bubbles: true, button: 0 });
    expect(activates).toEqual([]);
    expect(list.selectedRank).toBe(0);
  });

  it('a plain click on row text still selects and activates; grid keys still work', () => {
    const activates: number[] = [];
    const list = mount({ columns: editableColumns, onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 4), 4));
    const cell = rowHost(2).querySelector('[role="gridcell"]') ?? rowHost(2);
    pressAndRelease(cell, { bubbles: true, button: 0 });
    expect(list.selectedRank).toBe(2); //
    expect(activates).toEqual([2]); //

    expect(keydown(container, 'ArrowDown').defaultPrevented).toBe(true); //
    expect(list.selectedRank).toBe(3);
    keydown(container, ' ');
    expect(list.selectedRanks).toEqual([3]); //
  });
});

describe('VirtualList — a press activates on pointerup, never on a drag-off or pan', () => {
  /** Dispatches a primary touch (or pen) pointer event; `pointerId` 1 unless `init` overrides it. */
  const press = (type: string, target: EventTarget, init: PointerEventInit = {}): void => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        button: 0,
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientX: 5,
        clientY: 3 * ROW_H + 5,
        ...init,
      })
    );
  };

  it('a touch pointerdown followed by pointercancel does not move the cursor or fire onRowActivate', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));

    press('pointerdown', rowHost(3));
    expect(activates).toEqual([]); // nothing happens before the browser decides tap vs pan
    expect(list.selectedRank).toBe(0);
    press('pointercancel', rowHost(3));
    press('pointerup', rowHost(3)); // a stray up after the cancel must not revive the tap

    expect(activates).toEqual([]);
    expect(list.selectedRank).toBe(0);
  });

  it('a touch tap (pointerdown + pointerup without movement) activates once', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));

    press('pointerdown', rowHost(3));
    press('pointermove', rowHost(3), { clientX: 8, clientY: 3 * ROW_H + 9 }); // within the slop
    press('pointerup', rowHost(3), { pointerId: 2 }); // another pointer's up is not this tap's
    expect(activates).toEqual([]);
    press('pointerup', rowHost(3), { clientX: 8, clientY: 3 * ROW_H + 9 });
    press('pointerup', rowHost(3)); // the gesture is over: a second up does nothing

    expect(activates).toEqual([3]);
    expect(list.selectedRank).toBe(3);
  });

  it('a touch drag beyond the slop does not activate', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));

    press('pointerdown', rowHost(3));
    press('pointermove', rowHost(3), { clientY: 3 * ROW_H + 5 + 11 });
    press('pointermove', rowHost(3)); // dragging back over the start does not restore the tap
    press('pointerup', rowHost(3));
    // An up that lands beyond the slop with no move reported in between is a drag too.
    press('pointerdown', rowHost(2));
    press('pointerup', rowHost(2), { clientX: 5 + 11 });

    expect(activates).toEqual([]);
    expect(list.selectedRank).toBe(0);
  });

  it('a touch contact during which the list scrolled does not activate', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 20), 20));

    press('pointerdown', rowHost(3));
    container.scrollTop = 40;
    expect(container.scrollTop).toBe(40);
    press('pointerup', rowHost(3));

    expect(activates).toEqual([]);
    expect(list.selectedRank).toBe(0);
  });

  it('a touch tap whose row moved before the release opens no other row', () => {
    const opened: Array<string | undefined> = [];
    const list = mount({
      rowId: (row) => row.id,
      onRowActivate: (_rank, row) => opened.push(row?.id),
    });
    list.apply(reset(0, mkRows(0, 6), 6));

    press('pointerdown', rowHost(3));
    // Live data puts a row above, so another row is under the finger now.
    list.apply(reset(0, [{ id: 'new', title: 'New' }, ...mkRows(0, 6)], 7));
    press('pointerup', rowHost(3));
    expect(opened).toEqual([]);
    expect(list.selectedRank).toBe(1); // still t0, which the cursor was on

    press('pointerdown', rowHost(3));
    // New objects for the same rows are no other rows.
    list.apply(reset(0, [{ id: 'new', title: 'New' }, ...mkRows(0, 6)], 7));
    press('pointerup', rowHost(3));
    expect(opened).toEqual(['t2']);
  });

  const mouse = { pointerType: 'mouse', buttons: 1 };
  /** Coordinates just inside `el`, which is where a real mouse event on it would be. */
  const over = (el: Element): PointerEventInit => {
    const box = el.getBoundingClientRect();
    return { clientX: box.x + 5, clientY: box.y + 5 };
  };
  const mouseAt = (type: string, el: Element, init: PointerEventInit = {}): void =>
    press(type, el, { ...mouse, ...over(el), ...init });

  it.each(['mouse', ''])(
    'a press with pointerType "%s" activates once, on release over its row',
    (pointerType) => {
      const activates: number[] = [];
      const list = mount({ onRowActivate: (rank) => activates.push(rank) });
      list.apply(reset(0, mkRows(0, 6), 6));

      mouseAt('pointerdown', rowHost(3), { pointerType });
      expect(activates).toEqual([]);
      expect(list.selectedRank).toBe(0);
      // Farther than the touch slop, but still on the row.
      mouseAt('pointerup', rowHost(3).children[1]!, { pointerType });
      mouseAt('pointerup', rowHost(3), { pointerType });

      expect(activates).toEqual([3]);
      expect(list.selectedRank).toBe(3);
    }
  );

  it('a mouse press released off its row does nothing', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));
    const header = container.querySelector('[role="row"]')!;

    for (const target of [rowHost(2), header]) {
      mouseAt('pointerdown', rowHost(3));
      mouseAt('pointerup', target);
      mouseAt('pointerup', rowHost(3)); // the press is over: this up does nothing
    }
    // Gecko's release of a text-selection drag: targeted at the pressed row, released elsewhere.
    mouseAt('pointerdown', rowHost(3));
    mouseAt('pointerup', rowHost(3), over(rowHost(2)));

    expect(activates).toEqual([]);
    expect(list.selectedRank).toBe(0);
  });

  it('a mouse press whose release was never delivered is dropped', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));

    mouseAt('pointerdown', rowHost(3));
    mouseAt('pointermove', rowHost(3), { buttons: 0 });
    mouseAt('pointerup', rowHost(3));

    expect(activates).toEqual([]);
  });

  it('a mouse press does not open a different row that moved under the pointer', () => {
    const activates: number[] = [];
    const list = mount({ rowId: (r) => r.id, onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));

    mouseAt('pointerdown', rowHost(3));
    list.apply(reset(0, mkRows(10, 6), 6));
    mouseAt('pointerup', rowHost(3));

    expect(activates).toEqual([]);
  });

  it('a mouse that stays where it went down opens its row when the page moved below it', () => {
    const activates: number[] = [];
    const list = mount({ rowId: (r) => r.id, onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));
    const at = over(rowHost(3));

    mouseAt('pointerdown', rowHost(3));
    container.style.marginTop = `${ROW_H}px`;
    mouseAt('pointerup', rowHost(2), at);
    expect(activates).toEqual([3]);

    // The list's own scroll puts another row there.
    container.style.marginTop = '';
    mouseAt('pointerdown', rowHost(3));
    container.scrollTop = ROW_H;
    mouseAt('pointerup', rowHost(4), at);
    expect(activates).toEqual([3]);
  });

  it.each(['mouse', 'touch'])('a %s press does nothing once its row has no data', (pointerType) => {
    const activates: number[] = [];
    const list = mount({ rowId: (r) => r.id, onRowActivate: (rank) => activates.push(rank) });
    const rows = mkRows(0, 6);
    list.apply(reset(0, rows, 6));
    const host = rowHost(3);
    const at = { pointerType, ...over(host) };

    press('pointerdown', host, at);
    list.apply(reset(0, rows.map((row, i) => (i === 3 ? null : row)) as Row[], 6));
    press('pointerup', container, at);

    expect(activates).toEqual([]);
    expect(list.selectedRank).toBe(0);
  });

  it('a mouse release is recognized inside a closed shadow root', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    const outer = document.createElement('div');
    document.body.append(outer);
    outer.attachShadow({ mode: 'closed' }).append(container);
    list.apply(reset(0, mkRows(0, 6), 6));

    mouseAt('pointerdown', rowHost(3), { composed: true });
    mouseAt('pointerup', rowHost(3), { composed: true });
    outer.remove();

    expect(activates).toEqual([3]);
  });

  it('a real drag from one row to another opens neither', async () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));

    await userEvent.dragAndDrop(rowHost(1), rowHost(3));
    expect(activates).toEqual([]);
    await userEvent.click(rowHost(3));
    expect(activates).toEqual([3]);
  });

  it('opens the row once for a press with no pointerdown, as Safari sends after a text drag', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));
    // The recorded sequence: the press on selected text, then the click after the drag.
    const send = (type: string, rank: number): void => {
      const Kind = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      rowHost(rank).dispatchEvent(
        new Kind(type, { bubbles: true, button: 0, detail: 1, pointerId: 1 } as PointerEventInit)
      );
    };
    send('pointerdown', 1);
    send('mousedown', 1);
    for (const type of ['mousedown', 'pointerup', 'mouseup', 'click']) send(type, 2);

    expect(activates).toEqual([2]);
    expect(list.selectedRank).toBe(2);
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) send(type, 3);
    expect(activates).toEqual([2, 3]);
  });

  it('a pen contact behaves like touch: activates on pointerup, not after pointercancel', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));

    press('pointerdown', rowHost(2), { pointerType: 'pen' });
    press('pointercancel', rowHost(2), { pointerType: 'pen' });
    expect(activates).toEqual([]);
    press('pointerdown', rowHost(4), { pointerType: 'pen' });
    expect(activates).toEqual([]);
    press('pointerup', rowHost(4), { pointerType: 'pen' });

    expect(activates).toEqual([4]);
    expect(list.selectedRank).toBe(4);
  });

  it('a touch tap on a cell <input> does not select or activate the row', () => {
    const activates: number[] = [];
    const list = mount({
      columns: [{ key: 'title', cell: (r) => html`<input class="rename" .value=${r.title} />` }],
      onRowActivate: (rank) => activates.push(rank),
    });
    list.apply(reset(0, mkRows(0, 4), 4));
    const input = container.querySelectorAll('input.rename')[2];
    if (!input) throw new Error('no cell input rendered');

    press('pointerdown', input);
    press('pointerup', input);

    expect(activates).toEqual([]);
    expect(list.selectedRank).toBe(0);
  });

  it('a non-primary touch neither taps nor lets the primary contact finish as a tap', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));

    press('pointerdown', rowHost(2), { pointerId: 2, isPrimary: false });
    press('pointerup', rowHost(2), { pointerId: 2, isPrimary: false });
    expect(activates).toEqual([]);
    // A second finger landing mid-tap makes the gesture a pinch or two-finger pan.
    press('pointerdown', rowHost(3));
    press('pointerdown', rowHost(4), { pointerId: 2, isPrimary: false });
    press('pointerup', rowHost(3));

    expect(activates).toEqual([]);
    expect(list.selectedRank).toBe(0);
  });

  it('a re-rank during the contact activates the rank the finger went down on', () => {
    const activated: Array<string | undefined> = [];
    const list = mount({ onRowActivate: (_rank, row) => activated.push(row?.id) });
    list.apply(reset(0, mkRows(0, 6), 6));

    press('pointerdown', rowHost(2));
    // The rows re-rank under the finger; the up lands on whichever host is there now.
    list.apply(reset(0, mkRows(10, 6), 6));
    press('pointerup', rowHost(0));

    expect(activated).toEqual(['t12']);
    expect(list.selectedRank).toBe(2);
  });

  it('a tap whose rank left the result before pointerup does nothing', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));

    press('pointerdown', rowHost(4));
    list.apply(reset(0, mkRows(0, 3), 3));
    press('pointerup', container);

    expect(activates).toEqual([]);
    expect(list.selectedRank).toBe(0);
  });

  it('dispose() mid-gesture removes every gesture listener and never activates', () => {
    const added: Array<[string, unknown]> = [];
    const removed: Array<[string, unknown]> = [];
    const addListener = document.addEventListener.bind(document);
    const removeListener = document.removeEventListener.bind(document);
    const add = vi
      .spyOn(document, 'addEventListener')
      .mockImplementation((type: string, listener, options) => {
        if (type.startsWith('pointer')) added.push([type, listener]);
        addListener(type, listener, options);
      });
    const remove = vi
      .spyOn(document, 'removeEventListener')
      .mockImplementation((type: string, listener, options) => {
        if (type.startsWith('pointer')) removed.push([type, listener]);
        removeListener(type, listener, options);
      });
    try {
      const activates: number[] = [];
      const list = mount({ onRowActivate: (rank) => activates.push(rank) });
      list.apply(reset(0, mkRows(0, 6), 6));

      press('pointerdown', rowHost(3));
      expect(added.map(([type]) => type).sort()).toEqual([
        'pointercancel',
        'pointermove',
        'pointerup',
      ]);
      list.dispose();
      currentList = undefined;
      press('pointerup', document);

      expect(removed).toHaveLength(added.length);
      expect(removed).toEqual(expect.arrayContaining(added));
      expect(activates).toEqual([]);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });
});

describe('VirtualList — a click with no press behind it (detail 0) is a tap', () => {
  it('row.click() moves the cursor, selects and activates once, without moving focus', () => {
    const activates: number[] = [];
    const selected: number[] = [];
    const changes: number[][] = [];
    const list = mount({
      onRowActivate: (rank) => activates.push(rank),
      onCursorChange: (rank) => selected.push(rank),
      onSelectionChange: (ranks) => changes.push(ranks),
    });
    list.apply(reset(0, mkRows(0, 6), 6));
    list.toggleSelection(1);
    selected.length = 0;
    changes.length = 0;
    const outside = document.createElement('input');
    document.body.append(outside);
    outside.focus();

    (rowHost(3).firstElementChild as HTMLElement).click();

    expect(document.activeElement).toBe(outside);
    outside.remove();
    expect(list.selectedRank).toBe(3);
    // The multi-selection collapses to the cursor row, reported once.
    expect(rowHost(3).getAttribute('aria-selected')).toBe('true');
    expect(rowHost(1).getAttribute('aria-selected')).toBe('false');
    expect(activates).toEqual([3]);
    expect(selected).toEqual([3]);
    expect(changes).toEqual([[]]);
  });

  it('keeps the modifiers a tap has: Ctrl/Cmd toggles, Shift selects a range', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));
    const click = (rank: number, init: MouseEventInit): void => {
      rowHost(rank).dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));
    };
    click(1, {});

    click(3, { ctrlKey: true });
    click(4, { metaKey: true });
    expect(list.selectedRanks).toEqual([1, 3, 4]);
    click(2, { shiftKey: true });
    expect(list.selectedRanks).toEqual([2, 3, 4]); // from the anchor, row 4
    expect(activates).toEqual([1]);
  });

  it('ignores the header, the container and a click with a detail', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));
    list.selectIndex(2);

    container.querySelector<HTMLElement>('[role="columnheader"]')!.click();
    container.click();
    rowHost(4).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));

    expect(activates).toEqual([]);
    expect(list.selectedRank).toBe(2);
  });

  it('dispose() removes the click listener', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 6), 6));
    const host = rowHost(3) as HTMLElement;

    list.dispose();
    currentList = undefined;
    container.append(host);
    host.click();

    expect(activates).toEqual([]);
  });
});
