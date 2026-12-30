// The opt-in `keymap` option of the grid: a preview key (tap toggles, hold shows until release),
// configurable selection-toggle keys, a cursor that moves without touching the selection, and a
// grid that is not multi-selectable when nothing listens to its selection.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { createTable } from './table.js';
import { type VirtualList, type VirtualListOptions, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
  title: string;
}

const HELD_MS = 600;
let container: HTMLElement;
let dispose: (() => void) | undefined;

const rowsOf = (...ids: string[]): Row[] => ids.map((id) => ({ id, title: `Task ${id}` }));
const FIVE = rowsOf('a', 'b', 'c', 'd', 'e');

const reset = (rows: Row[]): ProjectionDelta<Row> => ({
  kind: 'reset',
  result: { rows, start: 0, count: rows.length },
});

function mount(opts: Partial<VirtualListOptions<Row>> = {}, rows = FIVE): VirtualList<Row> {
  container = document.createElement('div');
  document.body.append(container);
  const list = createVirtualList<Row>({
    container,
    rowHeight: 20,
    columns: [{ key: 'title', cell: (r) => r.title }],
    viewportHeight: 200,
    rowId: (r) => r.id,
    multiselectable: true,
    ...opts,
  });
  dispose = () => list.dispose();
  list.apply(reset(rows));
  return list;
}

/** Records `onPreview` calls as `id@rank open|closed`. */
function mountPreview(rows = FIVE) {
  const calls: string[] = [];
  const onPreview = (rank: number, row: Row | null, open: boolean): void => {
    calls.push(`${row?.id ?? '-'}@${rank} ${open ? 'open' : 'closed'}`);
  };
  const keymap = { preview: { key: 'Space', onPreview } };
  return { calls, list: mount({ keymap, onSelectionChange: () => {} }, rows) };
}

function send(
  type: 'keydown' | 'keyup',
  k: string,
  init: KeyboardEventInit = {},
  target: Element = container
): KeyboardEvent {
  const event = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}
const down = (k: string, init?: KeyboardEventInit): KeyboardEvent => send('keydown', k, init);

/** Releases `k` as if `heldMs` had passed since the press at `from`. */
function release(k: string, from: KeyboardEvent, heldMs = 0): void {
  const event = new KeyboardEvent('keyup', { key: k, bubbles: true });
  Object.defineProperty(event, 'timeStamp', { value: from.timeStamp + heldMs });
  container.dispatchEvent(event);
}
const tap = (k: string): void => release(k, down(k), 50);

const ariaSelected = (): number[] =>
  [...container.querySelectorAll<HTMLElement>('[data-rowindex][aria-selected="true"]')].map((el) =>
    Number(el.dataset.rowindex)
  );

afterEach(() => {
  dispose?.();
  dispose = undefined;
  container?.remove();
});

describe('VirtualList keymap: preview key', () => {
  it('a tap opens the preview of the cursor row and the next tap closes it', () => {
    const { calls, list } = mountPreview();
    list.selectIndex(1);
    const press = down(' ');
    expect(press.defaultPrevented).toBe(true);
    release(' ', press, 50);
    expect(calls).toEqual(['b@1 open']);
    tap(' ');
    expect(calls).toEqual(['b@1 open', 'b@1 closed']);
  });

  it('a held key shows the preview until release', () => {
    const { calls } = mountPreview();
    const press = down(' ');
    expect(calls).toEqual(['a@0 open']);
    release(' ', press, HELD_MS);
    expect(calls).toEqual(['a@0 open', 'a@0 closed']);
  });

  it('auto-repeat does not toggle, and marks the press as held', () => {
    const { calls } = mountPreview();
    const press = down(' ');
    for (let i = 0; i < 3; i++) expect(down(' ', { repeat: true }).defaultPrevented).toBe(true);
    expect(calls).toEqual(['a@0 open']);
    release(' ', press, 50);
    expect(calls).toEqual(['a@0 open', 'a@0 closed']);
  });

  it('holding the key over an open preview keeps it until release', () => {
    const { calls } = mountPreview();
    tap(' ');
    const press = down(' ');
    expect(calls).toEqual(['a@0 open']);
    release(' ', press, HELD_MS);
    expect(calls).toEqual(['a@0 open', 'a@0 closed']);
  });

  it('losing focus while held ends the hold; a toggled preview survives losing focus', () => {
    const { calls } = mountPreview();
    container.focus();
    const press = down(' ');
    container.blur();
    expect(calls).toEqual(['a@0 open', 'a@0 closed']);
    container.focus();
    down(' ', { repeat: true }); // the key is still down: it must not reopen
    release(' ', press, HELD_MS);
    expect(calls).toHaveLength(2);

    tap(' ');
    container.blur();
    expect(calls.slice(2)).toEqual(['a@0 open']);
  });

  it('releases a Shift chord whose Shift went up first', () => {
    const onPreview = vi.fn();
    mount({ keymap: { preview: { key: 'Shift+p', onPreview } } });
    down('p');
    expect(onPreview).not.toHaveBeenCalled();
    const press = down('P', { shiftKey: true });
    release('p', press, HELD_MS);
    expect(onPreview.mock.calls.map((c) => c[2])).toEqual([true, false]);
  });

  it.each([
    ['Shift+Space', true, false],
    ['Space', false, true],
  ])('swallows the auto-repeat of a held %s when Shift changes mid-hold', (key, before, after) => {
    const calls: boolean[] = [];
    const onSelectionChange = vi.fn();
    const list = mount({
      keymap: { preview: { key, onPreview: (_rank, _row, open) => calls.push(open) } },
      onSelectionChange,
    });
    const press = down(' ', { code: 'Space', shiftKey: before });
    const changed = { code: 'Space', repeat: true, shiftKey: after };
    expect(down(' ', changed).defaultPrevented).toBe(true);
    list.closePreview(); // the key is still down, so its repeats are still the preview's
    expect(down(' ', changed).defaultPrevented).toBe(true);
    expect(onSelectionChange).not.toHaveBeenCalled();
    const up = new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true });
    Object.defineProperty(up, 'timeStamp', { value: press.timeStamp + HELD_MS });
    container.dispatchEvent(up);
    expect(calls).toEqual([true, false]);
  });

  it('follows the cursor while open, by keyboard and through the handle, and not once closed', () => {
    const { calls, list } = mountPreview();
    down('ArrowDown');
    expect(calls).toEqual([]);
    tap(' ');
    down('ArrowDown');
    down('ArrowDown', { ctrlKey: true });
    list.selectIndex(4);
    down('End'); // already on the last row
    expect(calls).toEqual(['b@1 open', 'c@2 open', 'd@3 open', 'e@4 open']);
    tap(' ');
    down('Home');
    expect(calls.slice(4)).toEqual(['e@4 closed']);
  });

  it('follows its row across a delta, and the row that takes the place of a removed one', () => {
    const { calls, list } = mountPreview();
    list.selectIndex(1);
    tap(' ');
    list.apply(reset([...rowsOf('new'), ...FIVE]));
    expect(calls).toEqual(['b@1 open', 'b@2 open']);
    list.apply(reset(rowsOf('new', 'a', 'c')));
    expect(calls.slice(2)).toEqual(['c@2 open']);
    list.apply(reset([]));
    expect(calls.slice(3)).toEqual(['c@2 closed']);
  });

  it('keeps its row while the window scrolls away, and reports a row delivered later', () => {
    const { calls, list } = mountPreview();
    const page = (start: number, rows: Row[]): ProjectionDelta<Row> => ({
      kind: 'reset',
      result: { rows, start, count: 100 },
    });
    list.apply(page(0, FIVE));
    tap(' ');
    list.apply(page(50, rowsOf('x', 'y')));
    expect(calls).toEqual(['a@0 open']);
    list.selectIndex(60);
    list.apply(page(60, rowsOf('z')));
    expect(calls.slice(1)).toEqual(['-@60 open', 'z@60 open']);
  });

  it('closePreview() closes it once, and the held key does not reopen or close it again', () => {
    const { calls, list } = mountPreview();
    const press = down(' ');
    list.closePreview();
    list.closePreview();
    down(' ', { repeat: true });
    release(' ', press, HELD_MS);
    expect(calls).toEqual(['a@0 open', 'a@0 closed']);
  });

  it('opens nothing in an empty grid', () => {
    const { calls } = mountPreview([]);
    tap(' ');
    expect(calls).toEqual([]);
  });
});

describe('VirtualList keymap: selection', () => {
  const keymap = { toggleSelection: ['x', 'Shift+Space'], keepSelection: true };

  it('toggles with each configured key, in either letter case, and not with bare Space', () => {
    const list = mount({ keymap, onSelectionChange: () => {} });
    expect(down('x').defaultPrevented).toBe(true);
    down('ArrowDown');
    down(' ', { shiftKey: true });
    down('ArrowDown');
    down('X'); // Caps Lock
    expect(list.selectedRanks).toEqual([0, 1, 2]);
    down(' ', { shiftKey: true });
    expect(list.selectedRanks).toEqual([0, 1]);
    expect(down(' ').defaultPrevented).toBe(false);
    expect(down('X', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(down('x', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(list.selectedRanks).toEqual([0, 1]);
  });

  it('a held toggle key toggles once', () => {
    const list = mount({ keymap, onSelectionChange: () => {} });
    down('x');
    down('x', { repeat: true });
    expect(list.selectedRanks).toEqual([0]);
  });

  it('keepSelection: a bare move keeps the selection, and the cursor row is not selected by itself', () => {
    const onSelectionChange = vi.fn();
    const list = mount({ keymap, onSelectionChange });
    expect(ariaSelected()).toEqual([]);
    down('ArrowDown');
    down('ArrowDown', { ctrlKey: true });
    expect(list.selectedRanks).toEqual([]);
    expect(onSelectionChange).not.toHaveBeenCalled();
    down('x');
    for (const k of ['ArrowUp', 'End', 'Home', 'PageDown']) down(k);
    expect(list.selectedRanks).toEqual([2]);
    expect(ariaSelected()).toEqual([2]);
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    down('Escape');
    expect(ariaSelected()).toEqual([]);
  });

  it('without keepSelection a bare move still collapses the selection', () => {
    const list = mount({ keymap: { toggleSelection: ['x'] }, onSelectionChange: () => {} });
    down('x');
    down('ArrowDown');
    expect(list.selectedRanks).toEqual([]);
    expect(ariaSelected()).toEqual([1]);
  });
});

describe('VirtualList keymap: a grid nothing selects in', () => {
  it('is what every grid is without `multiselectable`', () => {
    for (const opts of [{}, { keymap: {} }, { onSelectionChange: () => {} }]) {
      mount({ ...opts, multiselectable: false });
      expect(container.hasAttribute('aria-multiselectable')).toBe(false);
      dispose?.();
    }
    mount({ keymap: {} });
    expect(container.getAttribute('aria-multiselectable')).toBe('true');
  });

  it.each([
    ['with a keymap', { keymap: { toggleSelection: ['x'] } }],
    ['without a keymap', {}],
  ])(
    'takes no selection key and no modifier click %s, and still moves and activates',
    (_, opts) => {
      const onRowActivate = vi.fn();
      const onSelectionChange = vi.fn();
      const list = mount({ ...opts, multiselectable: false, onRowActivate, onSelectionChange });
      list.selectIndex(1);
      for (const [k, init] of [
        ['x', {}],
        [' ', {}],
        [' ', { shiftKey: true }],
        [' ', { ctrlKey: true }],
        ['a', { ctrlKey: true }],
        ['a', { metaKey: true }],
        ['ArrowDown', { shiftKey: true }],
        ['End', { shiftKey: true }],
        ['ArrowDown', { ctrlKey: true }],
        ['Escape', {}],
      ] as const) {
        expect(down(k, init).defaultPrevented, `${k} ${JSON.stringify(init)}`).toBe(false);
      }
      const row = container.querySelector('[data-rowindex="3"]');
      for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
        for (const type of ['pointerdown', 'pointerup']) {
          row?.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, ...init }));
        }
      }
      expect(list.selectedRank).toBe(1);
      expect(list.selectedRanks).toEqual([]);
      expect(onSelectionChange).not.toHaveBeenCalled();
      expect(onRowActivate).not.toHaveBeenCalled();

      down('ArrowDown');
      down('Enter');
      expect(onRowActivate).toHaveBeenCalledExactlyOnceWith(2, FIVE[2]);
    }
  );

  it('selects nothing from the keyboard of a user, who still reaches every row', async () => {
    const onRowActivate = vi.fn();
    const onSelectionChange = vi.fn();
    const list = mount({ multiselectable: false, onRowActivate, onSelectionChange });
    container.focus();
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await userEvent.keyboard('{Control>}a{/Control}');
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{Shift>} {/Shift}');
    expect(list.selectedRank).toBe(1);
    expect(ariaSelected()).toEqual([1]);
    expect(onSelectionChange).not.toHaveBeenCalled();

    for (const [keys, rank] of [
      ['{ArrowUp}', 0],
      ['{End}', 4],
      ['{Home}', 0],
      ['{PageDown}', 4],
      ['{PageUp}', 0],
      ['{Control>}{End}{/Control}', 4],
      ['{Control>}{Home}{/Control}', 0],
    ] as const) {
      await userEvent.keyboard(keys);
      expect(list.selectedRank, keys).toBe(rank);
    }
    await userEvent.keyboard('{Enter}');
    expect(onRowActivate).toHaveBeenCalledExactlyOnceWith(0, FIVE[0]);
  });
});

describe('VirtualList keymap: keys that are not the grid’s', () => {
  function mountAll() {
    const onPreview = vi.fn();
    const list = mount({
      columns: [
        {
          key: 'title',
          cell: () => Object.assign(document.createElement('input'), { className: 'in-row' }),
        },
      ],
      keymap: { preview: { key: 'Space', onPreview }, toggleSelection: ['x'] },
      onSelectionChange: () => {},
    });
    return { list, onPreview };
  }

  it('leaves keys typed in a field alone, in a row or elsewhere in the container', () => {
    const { list, onPreview } = mountAll();
    const sibling = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    container.append(sibling, editable);
    const inRow = container.querySelector('.in-row');
    if (!inRow) throw new Error('no field rendered');
    for (const target of [inRow, sibling, editable]) {
      for (const k of [' ', 'x', 'ArrowDown']) {
        expect(send('keydown', k, {}, target).defaultPrevented).toBe(false);
      }
    }
    expect(onPreview).not.toHaveBeenCalled();
    expect(list.selectedRanks).toEqual([]);
    expect(list.selectedRank).toBe(0);
  });

  it('leaves IME composition and already prevented keys alone', () => {
    const { list, onPreview } = mountAll();
    for (const k of [' ', 'x']) {
      expect(down(k, { isComposing: true }).defaultPrevented).toBe(false);
      expect(down(k, { keyCode: 229 }).defaultPrevented).toBe(false);
    }
    const take = (e: Event): void => e.preventDefault();
    document.addEventListener('keydown', take, true);
    try {
      down(' ');
      down('x');
    } finally {
      document.removeEventListener('keydown', take, true);
    }
    expect(onPreview).not.toHaveBeenCalled();
    expect(list.selectedRanks).toEqual([]);
  });
});

describe('createTable keymap', () => {
  it('threads the keymap through, and gives none of its keys to the rows from the header row', () => {
    container = document.createElement('div');
    document.body.append(container);
    const onPreview = vi.fn();
    const table = createTable<Row>({
      caption: 'Tasks',
      container,
      rowHeight: 20,
      viewportHeight: 200,
      columns: [{ key: 'title', cell: (r) => r.title, sortable: true }],
      rowId: (r) => r.id,
      multiselectable: true,
      keymap: { preview: { key: 'p', onPreview }, toggleSelection: ['x'] },
    });
    dispose = () => table.dispose();
    table.apply(reset(FIVE));
    down('ArrowUp'); // to the header row
    down('x');
    tap('p');
    expect(table.list.selectedRanks).toEqual([]);
    expect(onPreview).not.toHaveBeenCalled();
    down('ArrowDown');
    down('x');
    tap('p');
    expect(table.list.selectedRanks).toEqual([0]);
    expect(onPreview).toHaveBeenCalledExactlyOnceWith(0, FIVE[0], true);
  });
});
