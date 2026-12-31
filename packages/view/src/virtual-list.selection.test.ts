// Dedicated a11y + behaviour coverage for the owned grid's multi-selection primitive.
// Single-row roving focus lives alongside an explicit selection set: `aria-activedescendant`
// tracks focus, `aria-selected` tracks the selection set, and the set survives windowing because
// it holds absolute ranks (not row objects or DOM nodes).
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { capture } from './diagnostics.js';
import type { SelectionChangeDetail } from './grid-view.js';
import {
  type VirtualListColumn,
  type VirtualList,
  type VirtualListOptions,
  createVirtualList,
} from './virtual-list.js';

interface Row {
  id: string;
  title: string;
}

const columns: VirtualListColumn<Row>[] = [
  { key: 'id', cell: (r) => r.id },
  { key: 'title', cell: (r) => r.title },
];

const rowId = (r: Row): string => r.id;

const ROW_H = 20;
let container: HTMLElement;
// Undisposed instances leave their per-row effects and container listeners live for the rest of
// the file; disposing in afterEach keeps each test's VirtualList fully torn down.
let currentList: VirtualList<Row> | undefined;

function mount(opts: Partial<Parameters<typeof createVirtualList<Row>>[0]> = {}) {
  container = document.createElement('div');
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

const patch = (
  changes: Array<{ pos: number; row: Row | null }>,
  count: number
): ProjectionDelta<Row> => ({ kind: 'patch', changes, count });

const ariaSelected = (rank: number): string | null =>
  container.querySelector(`[data-rowindex="${rank}"]`)?.getAttribute('aria-selected') ?? null;

/** The pooled row host element rendered for a given rank (the realistic pointerdown target). */
const rowHost = (rank: number): Element => {
  const el = container.querySelector(`[data-rowindex="${rank}"]`);
  if (!el) throw new Error(`no row host rendered for rank ${rank}`);
  return el;
};

const key = (k: string, mods: Partial<KeyboardEventInit> = {}): void => {
  container.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...mods }));
};

afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  container?.remove();
});

describe('VirtualList — multi-selection set (a11y)', () => {
  it('Space toggles the focused row into the selection set and aria-selected tracks it', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 6), 6));

    key('ArrowDown'); // focus row 1
    key(' '); // toggle row 1 into the set

    expect(list.selectedRanks).toEqual([1]);
    expect(ariaSelected(1)).toBe('true');
    expect(ariaSelected(0)).toBe('false');
  });

  it('builds a multi-row set across several toggles; aria-selected reflects exactly the set', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 6), 6));

    list.toggleSelection(1);
    list.toggleSelection(3);
    list.toggleSelection(4);

    expect(list.selectedRanks).toEqual([1, 3, 4]);
    expect(ariaSelected(1)).toBe('true');
    expect(ariaSelected(3)).toBe('true');
    expect(ariaSelected(4)).toBe('true');
    expect(ariaSelected(2)).toBe('false');
    expect(ariaSelected(0)).toBe('false');
  });

  it('toggling a selected row removes it from the set', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 6), 6));
    list.toggleSelection(2);
    list.toggleSelection(4); // keep the set non-empty so aria-selected stays in set-mode
    expect(list.selectedRanks).toEqual([2, 4]);
    list.toggleSelection(2); // remove row 2
    expect(list.selectedRanks).toEqual([4]);
    expect(ariaSelected(2)).toBe('false');
    expect(ariaSelected(4)).toBe('true');
  });

  it('an empty set reverts aria-selected to single-select-follows-focus parity', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 6), 6));
    list.toggleSelection(3); // engage multi-select
    list.toggleSelection(3); // ...then empty it (cursor now on row 3)
    expect(list.selectedRanks).toEqual([]);
    // With no explicit selection the grid behaves as single-select: the focused row reads selected.
    expect(ariaSelected(3)).toBe('true');
    expect(ariaSelected(0)).toBe('false');
  });

  it('Shift+ArrowDown range-extends the selection from the anchor', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 8), 8));

    key('ArrowDown'); // focus + anchor at row 1
    key('ArrowDown', { shiftKey: true }); // extend to row 2
    key('ArrowDown', { shiftKey: true }); // extend to row 3

    expect(list.selectedRanks).toEqual([1, 2, 3]);
    expect(list.selectedRank).toBe(3); // cursor followed the range head
    expect(ariaSelected(1)).toBe('true');
    expect(ariaSelected(2)).toBe('true');
    expect(ariaSelected(3)).toBe('true');
    expect(ariaSelected(0)).toBe('false');
  });

  it('selectRange selects an inclusive band between the anchor and the target', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 8), 8));
    list.selectIndex(5); // anchor at 5
    list.selectRange(2); // band 2..5
    expect(list.selectedRanks).toEqual([2, 3, 4, 5]);
    expect(list.selectedRank).toBe(2);
  });

  it('Ctrl+A selects all rows and Escape clears the set', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 5), 5));
    key('a', { ctrlKey: true });
    expect(list.selectedRanks).toEqual([0, 1, 2, 3, 4]);
    key('Escape');
    expect(list.selectedRanks).toEqual([]);
  });

  it('plain navigation collapses an existing multi-selection back to cursor-follow', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 6), 6));
    list.toggleSelection(1);
    list.toggleSelection(2);
    expect(list.selectedRanks).toEqual([1, 2]);

    key('ArrowDown'); // plain nav collapses the set
    expect(list.selectedRanks).toEqual([]);
    // With an empty set, aria-selected falls back to the roving cursor (single-select parity).
    expect(ariaSelected(list.selectedRank)).toBe('true');
  });

  it('selection survives windowing — the set holds absolute ranks, not row instances', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 5), 1000));
    list.toggleSelection(2);
    expect(ariaSelected(2)).toBe('true');

    // Window scrolls far away (row 2 leaves the DOM), then back: aria-selected must persist.
    list.apply({ kind: 'window', start: 500, rows: mkRows(500, 5) });
    expect(container.querySelector('[data-rowindex="2"]')).toBeNull();
    list.apply({ kind: 'window', start: 0, rows: mkRows(0, 5) });

    expect(list.selectedRanks).toEqual([2]);
    expect(ariaSelected(2)).toBe('true');
  });

  it('fires onSelectionChange with the sorted ranks and their rows', () => {
    const calls: Array<{ ids: string[]; ranks: number[] }> = [];
    const list = mount({
      onSelectionChange: (ranks, rows) => calls.push({ ranks, ids: rows.map(rowId) }),
    });
    list.apply(reset(0, mkRows(0, 6), 6));

    list.toggleSelection(3);
    list.toggleSelection(1);

    expect(calls.at(-1)).toEqual({ ranks: [1, 3], ids: ['t1', 't3'] });
  });

  it('Ctrl/Meta+pointer toggles a row without activating it; Shift+pointer range-selects', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 8), 8));

    // clientY offset by ROW_H (the header row's height) ahead of each row's own band.
    for (const type of ['pointerdown', 'pointerup']) {
      rowHost(1).dispatchEvent(new PointerEvent(type, { bubbles: true, ctrlKey: true }));
    }
    // Nothing was selected, so the cursor row (0) stays selected beside the clicked one.
    expect(list.selectedRanks).toEqual([0, 1]);
    expect(activates).toHaveLength(0); // modifier-select does not open the row

    for (const type of ['pointerdown', 'pointerup']) {
      rowHost(4).dispatchEvent(new PointerEvent(type, { bubbles: true, shiftKey: true }));
    }
    expect(list.selectedRanks).toEqual([1, 2, 3, 4]);
    expect(activates).toHaveLength(0);
  });

  it('keeps Enter as activation (not selection) so opening a row is unchanged', () => {
    const activates: number[] = [];
    const list = mount({ onRowActivate: (rank) => activates.push(rank) });
    list.apply(reset(0, mkRows(0, 5), 5));
    key('ArrowDown');
    key('Enter');
    expect(activates).toEqual([1]);
    expect(list.selectedRanks).toEqual([]); // Enter did not mutate the selection set
  });
});

describe('VirtualList — data-* state-exposure contract (ADR-0008)', () => {
  // Bare boolean presence attributes (Radix `data-selected` / `data-disabled` convention):
  // present when true, absent when false — the styling seam a headless consumer targets via
  // `[data-selected]` / `[data-cursor]`, alongside the retained `.selected`/`.cursor` classes.
  const hasSelected = (rank: number): boolean => rowHost(rank).hasAttribute('data-selected');
  const hasCursor = (rank: number): boolean => rowHost(rank).hasAttribute('data-cursor');

  it('emits data-selected on set members only, present/absent (not "true"/"false")', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 6), 6));
    list.toggleSelection(1);
    list.toggleSelection(3);

    expect(hasSelected(1)).toBe(true);
    expect(hasSelected(3)).toBe(true);
    expect(hasSelected(0)).toBe(false);
    expect(hasSelected(2)).toBe(false);
    // Presence attribute, never a stringly value — absent means unselected, no data-selected="false".
    expect(rowHost(1).getAttribute('data-selected')).toBe('');
    expect(rowHost(0).getAttribute('data-selected')).toBeNull();
  });

  it('emits data-cursor on exactly the roving-cursor row', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 6), 6));
    key('ArrowDown'); // cursor to row 1
    key('ArrowDown'); // cursor to row 2

    expect(hasCursor(2)).toBe(true);
    expect(hasCursor(1)).toBe(false);
    expect(hasCursor(0)).toBe(false);
  });

  it('with an empty set the cursor row is both data-selected and data-cursor (single-select parity)', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 6), 6));
    list.selectIndex(2); // roving cursor, no explicit set

    expect(list.selectedRanks).toEqual([]);
    expect(hasCursor(2)).toBe(true);
    expect(hasSelected(2)).toBe(true); // aria/data parity: focused row reads selected
    expect(hasSelected(0)).toBe(false);
    expect(hasCursor(0)).toBe(false);
  });

  it('clears data-selected/data-cursor when the pooled host is reused for an unselected row', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 5), 1000));
    list.toggleSelection(2);
    expect(hasSelected(2)).toBe(true);

    // Window far away: the pooled host that showed rank 2 now shows an unselected far row.
    list.apply({ kind: 'window', start: 500, rows: mkRows(500, 5) });
    expect(hasSelected(500)).toBe(false);
    expect(hasCursor(500)).toBe(false);
  });
});

describe('VirtualList — identity-keyed selection under live sync', () => {
  it('selection follows the row identity through a re-rank (the reported repro)', () => {
    // The user selects row "t0"; a sync patch swaps t0/t1 positions.
    const calls: Array<{ ids: string[] | undefined; ranks: number[]; rows: string[] }> = [];
    const list = mount({
      rowId,
      onSelectionChange: (ranks, rows, ids) => calls.push({ ranks, rows: rows.map(rowId), ids }),
    });
    list.apply(reset(0, mkRows(0, 2), 2));
    list.toggleSelection(0); // select row t0 (rank 0)
    expect(list.selectedRanks).toEqual([0]);
    expect(calls.at(-1)).toEqual({ ranks: [0], rows: ['t0'], ids: ['t0'] });
    const before = calls.length;

    // Sync re-ranks: t1 now leads, t0 follows.
    list.apply(
      patch(
        [
          { pos: 0, row: { id: 't1', title: 'Task 1' } },
          { pos: 1, row: { id: 't0', title: 'Task 0' } },
        ],
        2
      )
    );

    // The selection must track t0 to its new rank (1), not stay pinned to rank 0 (now t1).
    expect(list.selectedRanks).toEqual([1]);
    expect(ariaSelected(1)).toBe('true');
    expect(ariaSelected(0)).toBe('false');
    // The toolbar seam's `ids` names the row the user picked, not the rank's old occupant.
    expect(calls.at(-1)).toEqual({ ranks: [1], rows: ['t0'], ids: ['t0'] }); //
    expect(calls.length - before).toBe(1); //
  });

  it('ids name the surviving selected row after a removal above it', () => {
    const calls: Array<{ ids: string[] | undefined; rows: string[] }> = [];
    const list = mount({
      rowId,
      onSelectionChange: (_ranks, rows, ids) => calls.push({ rows: rows.map(rowId), ids }),
    });
    list.apply(reset(0, mkRows(0, 4), 4));
    list.toggleSelection(2); // select t2
    const before = calls.length;
    // t0 is removed; everything shifts up one.
    list.apply(
      patch(
        [
          { pos: 0, row: { id: 't1', title: 'Task 1' } },
          { pos: 1, row: { id: 't2', title: 'Task 2' } },
          { pos: 2, row: { id: 't3', title: 'Task 3' } },
          { pos: 3, row: null },
        ],
        3
      )
    );
    expect(calls.at(-1)).toEqual({ rows: ['t2'], ids: ['t2'] }); //
    expect(calls.length - before).toBe(1); //
  });

  it('every windowed selected id equals rowId(row) of the same emission, for any patch', () => {
    const calls: Array<{ ids: string[] | undefined; rows: string[] }> = [];
    const list = mount({
      rowId,
      onSelectionChange: (_ranks, rows, ids) => calls.push({ rows: rows.map(rowId), ids }),
    });
    const ids = ['t0', 't1', 't2', 't3', 't4'];
    list.apply(reset(0, mkRows(0, 5), 5));
    list.toggleSelection(0);
    list.toggleSelection(3);
    // A sequence of re-ranks (rotations and reversals) over the whole window.
    const orders = [
      [4, 3, 2, 1, 0],
      [1, 2, 3, 4, 0],
      [2, 0, 4, 1, 3],
      [0, 1, 2, 3, 4],
    ];
    for (const order of orders) {
      const before = calls.length;
      list.apply(
        patch(
          order.map((i, pos) => ({ pos, row: { id: ids[i] ?? '', title: `Task ${i}` } })),
          5
        )
      );
      expect(calls.length - before).toBeLessThanOrEqual(1); //
      const last = calls.at(-1);
      expect(last?.ids).toEqual(last?.rows); //
      expect([...(last?.ids ?? [])].sort()).toEqual(['t0', 't3']);
    }
  });

  it('a delta that both re-keys and backfills the selection emits once', () => {
    const calls: Array<{ ids: string[] | undefined }> = [];
    const list = mount({ rowId, onSelectionChange: (_r, _rows, ids) => calls.push({ ids }) });
    list.apply(reset(0, mkRows(0, 3), 6)); // ranks 3..5 not yet known
    list.toggleSelection(0);
    list.toggleSelection(4); // rank 4 picked before its row was delivered
    const before = calls.length;
    // One reset that re-ranks t0/t1 and delivers the unknown ranks 3..5.
    list.apply(
      reset(0, [{ id: 't1', title: 'Task 1' }, { id: 't0', title: 'Task 0' }, ...mkRows(2, 4)], 6)
    );
    expect(calls.length - before).toBe(1); //
    expect(calls.at(-1)?.ids).toEqual(['t0', 't4']);
  });

  it('the roving cursor follows its row identity through a re-rank', () => {
    const list = mount({ rowId });
    list.apply(reset(0, mkRows(0, 3), 3));
    list.selectIndex(0); // cursor on t0
    expect(list.selectedRank).toBe(0);

    list.apply(
      patch(
        [
          { pos: 0, row: { id: 't2', title: 'Task 2' } },
          { pos: 2, row: { id: 't0', title: 'Task 0' } },
        ],
        3
      )
    );

    expect(list.selectedRank).toBe(2); // cursor followed t0 to rank 2
  });

  it('drops an id that left the result set and re-emits onSelectionChange', () => {
    const calls: Array<{ ids: string[]; ranks: number[] }> = [];
    const list = mount({
      rowId,
      onSelectionChange: (ranks, rows) => calls.push({ ranks, ids: rows.map(rowId) }),
    });
    list.apply(reset(0, mkRows(0, 4), 4));
    list.toggleSelection(1); // select t1
    list.toggleSelection(2); // select t2
    expect(list.selectedRanks).toEqual([1, 2]);

    // Sync removes t1: t2/t3 shift up one, count drops to 3.
    list.apply(
      patch(
        [
          { pos: 1, row: { id: 't2', title: 'Task 2' } },
          { pos: 2, row: { id: 't3', title: 'Task 3' } },
          { pos: 3, row: null },
        ],
        3
      )
    );

    // t1 is gone; t2 followed to rank 1. Toolbar seam re-fires with the truthful set.
    expect(list.selectedRanks).toEqual([1]);
    expect(calls.at(-1)).toEqual({ ranks: [1], ids: ['t2'] });
  });

  it('without rowId, selection stays rank-based across a re-rank (documented fallback)', () => {
    const list = mount(); // no rowId
    list.apply(reset(0, mkRows(0, 2), 2));
    list.toggleSelection(0);
    list.apply(
      patch(
        [
          { pos: 0, row: { id: 't1', title: 'Task 1' } },
          { pos: 1, row: { id: 't0', title: 'Task 0' } },
        ],
        2
      )
    );
    // No identity to track: the selected rank is unchanged (now denotes t1). This is the fallback.
    expect(list.selectedRanks).toEqual([0]);
  });

  it('select-all on a grid larger than the loaded window selects every rank, loaded or not', () => {
    const calls: Array<{ all: unknown; ids: string[] | undefined; ranks: number[] }> = [];
    const list = mount({
      rowId,
      onSelectionChange: (ranks, _rows, ids, all) => calls.push({ all, ids, ranks }),
    });
    // Only the first 3 of 6 rows have ever been delivered — the other 3 are genuinely unknown.
    list.apply(reset(0, mkRows(0, 3), 6));
    list.selectAll();
    // The seam's ranks cover the window; every rank of the result is selected all the same, and the
    // host learns that from the flag, not from a list of ids.
    expect(calls.at(-1)).toEqual({
      all: { except: [], pending: [] },
      ids: ['t0', 't1', 't2'],
      ranks: [0, 1, 2],
    });
    expect(list.selectedRanks).toEqual([0, 1, 2, 3, 4, 5]);

    // The rest of the result streams in (e.g. the user scrolls): the selection did not change, so
    // the seam does not re-fire, and every rank is still selected.
    const before = calls.length;
    list.apply({ kind: 'window', start: 3, rows: mkRows(3, 3) });
    expect(calls.length).toBe(before);
    expect(list.selectedRanks).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('reports the ranks of a range that are not loaded as ranges, and their ids as they load', () => {
    const calls: unknown[] = [];
    const list = mount({
      rowId,
      onSelectionChange: (ranks, rows, ids, _all, pending) =>
        calls.push({ ids, pending, ranks, rows: rows.map(rowId) }),
    });
    list.apply(reset(2, mkRows(2, 2), 8));
    list.selectIndex(1);
    list.selectRange(6);
    expect(calls.splice(0)).toEqual([
      {
        ids: ['t2', 't3'],
        pending: [
          { end: 2, start: 1 },
          { end: 7, start: 4 },
        ],
        ranks: [2, 3],
        rows: ['t2', 't3'],
      },
    ]);
    // Rows 2 and 3 leave the window: they stay in `ids` and `ranks`, and `rows` has no gap for them.
    list.apply({ kind: 'window', start: 4, rows: mkRows(4, 2) });
    expect(calls.splice(0)).toEqual([
      {
        ids: ['t2', 't3', 't4', 't5'],
        pending: [
          { end: 2, start: 1 },
          { end: 7, start: 6 },
        ],
        ranks: [2, 3, 4, 5],
        rows: ['t4', 't5'],
      },
    ]);
    list.toggleSelection(6);
    list.toggleSelection(1);
    expect(calls.at(-1)).toMatchObject({ ids: ['t2', 't3', 't4', 't5'], pending: [] });
    expect(list.selectedRanks).toEqual([2, 3, 4, 5]);
  });

  it('without rowId, reports what is loaded at each gesture and the rest as ranges', () => {
    const calls: unknown[] = [];
    const list = mount({
      onSelectionChange: (ranks, rows, ids, all, pending) =>
        calls.push({ all, ids, pending, ranks, rows: rows.map((r) => r.id) }),
    });
    const rest = { all: undefined, ids: undefined };
    list.apply(reset(2, mkRows(2, 3), 8));
    list.apply(patch([{ pos: 3, row: null }], 8));
    list.selectAll();
    expect(calls.splice(0)).toEqual([
      {
        ...rest,
        pending: [
          { end: 2, start: 0 },
          { end: 4, start: 3 },
          { end: 8, start: 5 },
        ],
        ranks: [2, 4],
        rows: ['t2', 't4'],
      },
    ]);
    list.apply({ kind: 'window', start: 5, rows: mkRows(5, 3) });
    expect(calls).toEqual([]); // loading rows is no change of a selection by rank
    list.toggleSelection(6);
    expect(calls.splice(0)).toEqual([
      { ...rest, pending: [{ end: 5, start: 0 }], ranks: [5, 7], rows: ['t5', 't7'] },
    ]);
    list.apply(reset(0, mkRows(0, 2), 4));
    expect(calls.splice(0)).toEqual([
      { ...rest, pending: [{ end: 4, start: 2 }], ranks: [0, 1], rows: ['t0', 't1'] },
    ]);
    list.apply(reset(0, [], 0));
    list.apply(reset(0, mkRows(0, 2), 4));
    list.selectRange(3);
    expect(calls.splice(0)).toEqual([
      { ...rest, pending: [{ end: 4, start: 2 }], ranks: [0, 1], rows: ['t0', 't1'] },
    ]);
  });

  it('after selectAll(), a delta delivering rows that were not loaded does not re-fire onSelectionChange', () => {
    const calls: number[] = [];
    const list = mount({
      rowId,
      onSelectionChange: (ranks) => calls.push(ranks.length),
    });
    list.apply(reset(0, mkRows(0, 5), 6));
    // The window covers ranks 3 and 4, whose rows are not loaded.
    list.apply(
      patch(
        [3, 4].map((pos) => ({ pos, row: null })),
        6
      )
    );
    // A host has a rank only while it shows a loaded row.
    const shown = (): string[] =>
      [...container.querySelectorAll('[data-rowindex]')].map((host) => host.textContent);
    expect(shown()).toEqual(['t0Task 0', 't1Task 1', 't2Task 2']);
    list.selectAll();
    const before = calls.length;
    // The delta delivers the two rows; the selection itself has not changed.
    list.apply(
      patch(
        [
          { pos: 3, row: { id: 't3', title: 'Task 3' } },
          { pos: 4, row: { id: 't4', title: 'Task 4' } },
        ],
        6
      )
    );
    expect(shown().slice(3)).toEqual(['t3Task 3', 't4Task 4']);
    expect(calls.length).toBe(before);
    expect(list.selectedRanks).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('after selectAll(), reports the ranks deselected before their rows loaded as ranges, until they load', () => {
    const calls: unknown[] = [];
    const list = mount({
      rowId,
      onSelectionChange: (_ranks, _rows, ids, all, pending) => calls.push({ all, ids, pending }),
    });
    list.apply(reset(0, mkRows(0, 5), 8));
    list.apply(
      patch(
        [3, 4].map((pos) => ({ pos, row: null })),
        8
      )
    );
    list.selectAll();
    for (const rank of [1, 4, 6, 5]) list.toggleSelection(rank);
    const window = { ids: ['t0', 't2'], pending: [] };
    expect(calls.at(-1)).toEqual({
      ...window,
      all: { except: ['t1'], pending: [{ end: 7, start: 4 }] },
    });
    calls.length = 0;
    // Row 4 loads and row 3 with it: a deselected rank has an id now, and is in `except` alone.
    list.apply(
      patch(
        [3, 4].map((pos) => ({ pos, row: { id: `t${pos}`, title: '' } })),
        8
      )
    );
    expect(calls.splice(0)).toEqual([
      {
        all: { except: ['t1', 't4'], pending: [{ end: 7, start: 5 }] },
        ids: ['t0', 't2', 't3'],
        pending: [],
      },
    ]);
    list.toggleSelection(5); // selected again before it loaded
    list.apply(patch([], 6)); // and the result now ends before rank 6
    expect(calls.at(-1)).toMatchObject({ all: { except: ['t1', 't4'], pending: [] } });
    expect(list.selectedRanks).toEqual([0, 2, 3, 5]);
  });

  it('setSelection() takes the ranks deselected before their rows loaded from an earlier report', () => {
    const calls: unknown[] = [];
    const list = mount({
      rowId,
      onSelectionChange: (_ranks, _rows, _ids, all) => calls.push(all),
    });
    list.apply(reset(0, mkRows(0, 3), 8));
    list.setSelection({ except: ['t0'], pending: [{ end: 6, start: 2 }] });
    // Row 2 is loaded by now, so its rank is an id at once.
    expect(list.selectedRanks).toEqual([1, 6, 7]);
    expect(calls).toEqual([]);
    list.toggleSelection(7);
    const ranges = [
      { end: 6, start: 3 },
      { end: 8, start: 7 },
    ];
    expect(calls).toEqual([{ except: ['t0', 't2'], pending: ranges }]);
    list.setSelection({ except: ['t0', 't2'] }); // the same ids, and no ranks
    expect(list.selectedRanks).toEqual([1, 3, 4, 5, 6, 7]);
  });

  it('ids is omitted without rowId — the rank-only fallback is preserved', () => {
    const calls: Array<{ ids: string[] | undefined }> = [];
    const list = mount({ onSelectionChange: (_ranks, _rows, ids) => calls.push({ ids }) });
    list.apply(reset(0, mkRows(0, 3), 3));
    list.selectAll();
    expect(calls.at(-1)?.ids).toBeUndefined();
  });

  it('after selectAll() on a result larger than the window, the host is told every row is selected, minus its deselections', () => {
    type All = SelectionChangeDetail['all'];
    const calls: Array<{ all: All; ids: string[] | undefined }> = [];
    const list = mount({
      rowId,
      onSelectionChange: (_ranks, _rows, ids, all?: All) => calls.push({ all, ids }),
    });
    list.apply(reset(0, mkRows(0, 3), 500)); // 3 rows loaded of a 500-row result
    list.selectAll();
    // Not the 3 loaded ids: the flag says every row of the result, with nothing excepted.
    expect(calls.at(-1)?.all).toEqual({ except: [], pending: [] });

    list.toggleSelection(1); // the user deselects t1
    expect(calls.at(-1)?.all).toEqual({ except: ['t1'], pending: [] });
    expect(calls.at(-1)?.ids).toEqual(['t0', 't2']); // the window's selected rows only

    list.toggleSelection(1); // ...and selects it again
    expect(calls.at(-1)?.all).toEqual({ except: [], pending: [] });

    list.clearSelection();
    expect(calls.at(-1)).toEqual({ all: undefined, ids: [] }); // no longer select-all
  });
});

describe('VirtualList — a reset never retargets the selection to another row', () => {
  const row = (id: string): Row => ({ id, title: `Task ${id}` });
  const fullReset = (rows: Row[]): ProjectionDelta<Row> => reset(0, rows, rows.length);
  /** Ids of the rows rendered `aria-selected="true"`. */
  const selectedIdsInDom = (): string[] =>
    [...container.querySelectorAll('[data-rowindex][aria-selected="true"]')].map(
      (el) => el.getAttribute('data-id') ?? ''
    );

  it('deleting a selected row from a list that fits its window selects nothing else', () => {
    const emitted: Array<string[] | undefined> = [];
    const list = mount({
      rowId,
      viewportHeight: 400, // the window is larger than the 4-row result
      rowAttrs: (r) => ({ 'data-id': r.id }),
      onSelectionChange: (_ranks, _rows, ids) => emitted.push(ids),
    });
    list.apply(fullReset([row('A'), row('B'), row('C'), row('D')]));
    list.toggleSelection(1); // the user Ctrl-clicks B
    expect(emitted.at(-1)).toEqual(['B']);
    const before = emitted.length;

    // A collaborator deletes B: the window shrank, so the kernel's diffWindows sends a reset.
    list.apply(fullReset([row('A'), row('C'), row('D')]));

    expect(selectedIdsInDom()).toEqual([]); // C is not selected because of it
    expect(list.selectedRanks).toEqual([]);
    expect(emitted.length - before).toBe(1); // onSelectionChange fires…
    expect(emitted.at(-1)).toEqual([]); // …with the reduced set

    list.toggleSelection(2); // the next Ctrl-click (D) reports only what the user picked
    expect(emitted.at(-1)).toEqual(['D']); //
  });

  it('a reset that only moves the window (same data) leaves the selection unchanged', () => {
    const emitted: Array<string[] | undefined> = [];
    const list = mount({
      rowId,
      onSelectionChange: (_ranks, _rows, ids) => emitted.push(ids),
    });
    list.apply(reset(0, mkRows(0, 10), 50));
    list.toggleSelection(3); // t3
    list.toggleSelection(8); // t8
    const before = emitted.length;

    list.apply(reset(2, mkRows(2, 10), 50)); // ranks 3 and 8 still windowed, same rows
    expect(list.selectedRanks).toEqual([3, 8]); //
    list.apply(reset(20, mkRows(20, 10), 50)); // both ranks scrolled off-window
    expect(list.selectedRanks).toEqual([3, 8]); //
    list.apply(reset(0, mkRows(0, 10), 50)); // and back
    expect(list.selectedRanks).toEqual([3, 8]); //
    expect(emitted.length).toBe(before); // nothing to report
    expect(ariaSelected(3)).toBe('true');
    expect(ariaSelected(8)).toBe('true');
  });

  it('filtering an in-memory table (reset per query) never shows a row the user did not pick', () => {
    const list = mount({
      rowId,
      viewportHeight: 400,
      rowAttrs: (r) => ({ 'data-id': r.id }),
    });
    list.apply(fullReset(['t1', 't2', 't3', 't4', 't5'].map(row)));
    list.toggleSelection(0); // t1
    list.toggleSelection(3); // t4
    list.apply(fullReset([row('t2'), row('t4')])); // the filter keeps t2 and t4
    expect(selectedIdsInDom()).toEqual(['t4']); //
    list.apply(fullReset([row('t5')])); // narrower filter
    expect(selectedIdsInDom()).toEqual([]); //
    list.apply(fullReset(['t2', 't3', 't4'].map(row))); // the filter is cleared back
    expect(selectedIdsInDom()).toEqual([]); // t4 left the result; t3 never picked
    expect(list.selectedRanks).toEqual([]);
  });
});

describe('VirtualList — the cursor and the range anchor after the result shrinks', () => {
  it('Shift+ArrowUp selects only rows that exist, also once the others are back', async () => {
    const reported: Array<{ ids: string[] | undefined; ranks: number[] }> = [];
    const list = mount({
      rowId,
      onSelectionChange: (ranks, _rows, ids) => reported.push({ ids, ranks }),
    });
    list.apply(reset(0, mkRows(0, 100), 100));
    list.selectIndex(90);
    list.apply(reset(0, mkRows(0, 10), 10));
    container.focus();
    await userEvent.keyboard('{Shift>}{ArrowUp}{/Shift}');
    expect(reported).toEqual([{ ids: ['t8', 't9'], ranks: [8, 9] }]);
    list.apply(reset(0, mkRows(0, 100), 100));
    expect(list.selectedRanks).toEqual([8, 9]);
  });

  it.each<[string, VirtualListOptions<Row>['rowId'], ProjectionDelta<Row>, ProjectionDelta<Row>]>([
    ['a count delta', rowId, reset(0, mkRows(0, 100), 100), { kind: 'count', count: 10 }],
    ['no rowId', undefined, reset(0, mkRows(0, 100), 100), reset(0, mkRows(0, 10), 10)],
    ['an unloaded cursor row', rowId, reset(0, mkRows(0, 20), 100), reset(0, mkRows(0, 10), 10)],
  ])('stay within the result with %s', async (_, id, before, after) => {
    const opened: Array<[number, string | undefined]> = [];
    const list = mount({
      ...(id && { rowId: id }),
      onRowActivate: (rank, row) => opened.push([rank, row?.id]),
    });
    list.apply(before);
    list.selectIndex(90);
    list.apply(after);
    expect(list.selectedRank).toBe(9);
    container.focus();
    expect(container.nextElementSibling?.textContent).toBe('Row 10 of 10');
    await userEvent.keyboard('{Enter}');
    expect(opened).toEqual([[9, 't9']]);
    list.extendSelection(-1);
    expect(list.selectedRanks).toEqual([8, 9]);
  });

  it('go to the first row of an empty result', () => {
    const list = mount();
    list.apply(reset(0, mkRows(0, 100), 100));
    list.selectIndex(90);
    list.apply(reset(0, [], 0));
    expect(list.selectedRank).toBe(0);
  });
});

describe('VirtualList — a selected row outside the window keeps its identity', () => {
  const row = (id: string): Row => ({ id, title: `Task ${id}` });
  const WINDOW = 10;
  /** The full result the "server" holds; windows and patches are cut from it like diffWindows does. */
  let data: Row[] = [];
  const windowOf = (start: number): Row[] => data.slice(start, start + WINDOW);
  const resetAt = (start: number): ProjectionDelta<Row> =>
    reset(start, windowOf(start), data.length);
  /** A same-window data change, shaped as packages/store/src/delta.ts diffWindows shapes it. */
  const patchFor = (prev: Row[], start: number): ProjectionDelta<Row> =>
    patch(
      windowOf(start)
        .map((r, i) => ({ pos: start + i, row: r }))
        .filter((c, i) => prev[i]?.id !== c.row.id),
      data.length
    );
  const selectedIdsInDom = (): string[] =>
    [...container.querySelectorAll('[data-rowindex][aria-selected="true"]')].map(
      (el) => el.getAttribute('data-id') ?? ''
    );
  const mountTracked = (emitted: Array<string[] | undefined>): VirtualList<Row> =>
    mount({
      rowId,
      rowAttrs: (r) => ({ 'data-id': r.id }),
      onSelectionChange: (_ranks, _rows, ids) => emitted.push(ids),
    });

  it('an insert above a full window keeps the row it pushes past the edge', () => {
    data = Array.from({ length: 100 }, (_, i) => row(`t${i}`));
    const emitted: Array<string[] | undefined> = [];
    const list = mountTracked(emitted);
    list.apply(resetAt(0));
    list.toggleSelection(9); // the user Ctrl-clicks t9, the last row of the delivered window
    list.toggleSelection(3); // …and t3
    expect(emitted.at(-1)).toEqual(['t3', 't9']);

    // A collaborator creates a task that sorts first; same window [0,10), so the source patches.
    const prev = windowOf(0);
    data = [row('new'), ...data];
    list.apply(patchFor(prev, 0));

    // t9 is now at rank 10, just past the window: still selected, its rank not yet known.
    expect(emitted.at(-1)).toEqual(['t3', 't9']);
    expect(list.selectedRanks).toEqual([4]);
    list.apply(resetAt(5)); // the user scrolls a little
    expect(list.selectedRanks).toEqual([4, 10]); // t3 kept its known rank; t9 seen again at 10
    expect(emitted.at(-1)).toEqual(['t3', 't9']);
  });

  it('a row scrolled out of view stays selected as itself after an insert above it', () => {
    data = Array.from({ length: 100 }, (_, i) => row(`t${i}`));
    const emitted: Array<string[] | undefined> = [];
    const list = mountTracked(emitted);
    list.apply(resetAt(0));
    list.toggleSelection(2); // the user Ctrl-clicks t2
    expect(emitted.at(-1)).toEqual(['t2']);

    list.apply(resetAt(50)); // scroll far down: t2 is no longer windowed
    const prev = windowOf(50);
    data = [row('new'), ...data]; // a collaborator creates a task that sorts first
    list.apply(patchFor(prev, 50));
    expect(emitted.at(-1)).toEqual(['t2']);
    list.apply(resetAt(0)); // scroll back to the top

    // t2 now sits at rank 3. It — and only it — renders as selected.
    expect(selectedIdsInDom()).toEqual(['t2']);
    expect(list.selectedRanks).toEqual([3]);
    expect(emitted.at(-1)).toEqual(['t2']);
  });

  it('a selected row leaves the selection once a delta delivers the whole result without it', () => {
    data = Array.from({ length: 30 }, (_, i) => row(`t${i}`));
    const emitted: Array<string[] | undefined> = [];
    const list = mountTracked(emitted);
    list.apply(resetAt(0));
    list.toggleSelection(1);
    list.toggleSelection(2);
    // t1 is deleted while the user looks at a later window: nothing shows it left the result.
    list.apply(resetAt(20));
    data = data.filter((r) => r.id !== 't1');
    list.apply(resetAt(20));
    expect(emitted.at(-1)).toEqual(['t1', 't2']);
    // The host delivers the whole result: t1 is provably gone, t2 is at rank 1.
    list.apply(reset(0, data, data.length));
    expect(emitted.at(-1)).toEqual(['t2']);
    expect(list.selectedRanks).toEqual([1]);
  });
});

describe('VirtualList — ranks past the end of a shrunken result, without rowId', () => {
  const changes: number[][] = [];
  const shrunk = (count: number, select: (list: VirtualList<Row>) => void): VirtualList<Row> => {
    const list = mount({ onSelectionChange: (ranks) => changes.push(ranks) });
    list.apply(reset(0, mkRows(0, 10), 10));
    select(list);
    changes.length = 0;
    list.apply(reset(0, mkRows(0, count), count));
    return list;
  };

  it('leave the selection, which is reported once', () => {
    const list = shrunk(5, (made) => {
      made.selectIndex(3);
      made.selectRange(8);
    });
    expect(list.selectedRanks).toEqual([3, 4]);
    expect(changes).toEqual([[3, 4]]);
    list.apply(reset(0, mkRows(0, 10), 10));
    expect(list.selectedRanks).toEqual([3, 4]);
    expect(changes).toHaveLength(1);
  });

  it('leave no other row selected when all of them are gone', () => {
    const list = shrunk(5, (made) => made.toggleSelection(8));
    expect(list.selectedRank).toBe(4);
    expect(ariaSelected(4)).toBe('false');
    expect(changes).toEqual([[]]);
  });

  it('are no exceptions to a select-all any more', () => {
    const list = shrunk(5, (made) => {
      made.selectAll();
      made.toggleSelection(8);
    });
    expect(list.selectedRanks).toEqual([0, 1, 2, 3, 4]);
    list.apply(reset(0, mkRows(0, 10), 10));
    expect(list.selectedRanks).toHaveLength(10);
  });
});

// Without `rowId`, selection and an open editor are rank-based, so a live reorder can commit an
// edit against another row. An adopter supplying either callback without `rowId` gets a
// development warning.
describe('VirtualList — dev warning for rank-based selection/editing', () => {
  it('warns once in dev when onSelectionChange or onEditCommit is given without rowId', () => {
    const diagnostics = capture();
    try {
      mount({ onSelectionChange: () => {} });
      currentList?.dispose();
      mount({ onEditCommit: () => {} });
      currentList?.dispose();
      mount({ onSelectionChange: () => {}, rowId: (r) => r.id }); // identity-keyed: no warning
      currentList?.dispose();
      mount(); // neither callback: nothing to warn about
    } finally {
      diagnostics.stop();
    }
    expect(diagnostics.events.map((e) => e.code)).toEqual(['SB401', 'SB401']);
  });
});
