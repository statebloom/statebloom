import { describe, expect, it } from 'vitest';
import {
  type SelectionModel,
  type WindowIdentity,
  findRanks,
  holdsWholeResult,
  positionsShifted,
  remapCursorIdentity,
  remapEditingIdentity,
  shownStep,
  trackSelection,
  windowIdentity,
} from './virtual-list-identity.js';

// Helper: a row is just its id string here; rowId is identity.
const rowId = (r: string): string => r;

describe('windowIdentity', () => {
  it('pairs ranks and ids both ways and has neither for a row that is not loaded', () => {
    const { idByRank, rankById } = windowIdentity(['a', null, 'b'], 10, 13, rowId);
    expect([9, 10, 11, 12, 13].map((rank) => idByRank.get(rank))).toEqual([
      undefined,
      'a',
      undefined,
      'b',
      undefined,
    ]);
    expect([10, 11, 13].map((rank) => idByRank.has(rank))).toEqual([true, false, false]);
    expect(['a', 'b', 'c'].map((id) => rankById.get(id))).toEqual([10, 12, undefined]);
  });
});

describe('findRanks', () => {
  it('finds the rows asked for and reads no further than the last of them', () => {
    const read: string[] = [];
    const window = windowIdentity(['a', null, 'b', 'c', 'd'], 10, 15, (row) => {
      read.push(row);
      return row;
    });
    expect([...findRanks(window, ['c', undefined, 'a', 'a'])]).toEqual([
      ['a', 10],
      ['c', 13],
    ]);
    expect(read).toEqual(['a', 'b', 'c']);
    expect(findRanks(window, ['x', 'd'])).toEqual(new Map([['d', 14]]));
    read.length = 0;
    findRanks(window, [undefined]);
    expect(read).toEqual([]);
  });
});

describe('shownStep', () => {
  type Ids = ReadonlyArray<string | null>;
  const step = (before: Ids, after: Ids, count = 50) =>
    shownStep(win(before, 5, 50), win(after, 5, count));
  const reranked = (...from: Array<[number, number]>) => ({
    from: new Map(from),
    kind: 'reranked',
  });

  it('gives the rank each row was shown at when the same rows are in another order', () => {
    expect(step(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual(reranked([5, 7], [6, 5], [7, 6]));
    expect(step(['a', null, 'b'], ['b', null, 'a'])).toEqual(reranked([5, 7], [7, 5]));
    // Rows were added out of view in the same step.
    expect(step(['a', 'b', 'c'], ['a', 'c', 'b'], 53)).toEqual(reranked([5, 5], [6, 7], [7, 6]));
  });

  it('takes a row that came into view for a re-rank only when the result kept its size', () => {
    expect(step(['a', 'b', 'c'], ['x', 'a', 'b'])).toEqual(reranked([6, 5], [7, 6]));
    expect(step(['a', 'b', 'c'], ['x', 'a', 'b'], 51)).toEqual({ kind: 'replaced' }); // an insert
    expect(step(['a', 'b', 'c'], ['b', 'c', 'x'], 49)).toEqual({ kind: 'replaced' }); // a removal
    expect(step(['a', 'b', 'c'], ['b', 'c'], 49)).toEqual({ kind: 'replaced' });
  });

  it('follows no row among mostly other rows', () => {
    expect(step([], ['a', 'b'])).toEqual({ kind: 'replaced' });
    expect(step(['a', 'b'], ['x', 'a'])).toEqual({ kind: 'replaced' });
    expect(step(['a', 'b', 'c', 'd'], ['d', 'x', 'y', 'z'])).toEqual({ kind: 'replaced' });
  });

  it('tells rows that stayed from a row that was replaced in place', () => {
    expect(step(['a', 'b'], ['a', 'b'])).toEqual({ kind: 'kept' });
    expect(step(['a', 'b'], ['a', null])).toEqual({ kind: 'kept' });
    expect(step([], [])).toEqual({ kind: 'kept' });
    expect(step(['a', 'b'], ['a', 'x'])).toEqual({ kind: 'replaced' });
  });
});

// Convenience: build the pre/post maps the way the shell does.
function maps(
  prevRows: ReadonlyArray<string | null>,
  prevStart: number,
  nextRows: ReadonlyArray<string | null>,
  nextStart: number
): { nextRankById: WindowIdentity['rankById']; prevIdByRank: WindowIdentity['idByRank'] } {
  return {
    prevIdByRank: windowIdentity(prevRows, prevStart, 0, rowId).idByRank,
    nextRankById: windowIdentity(nextRows, nextStart, 0, rowId).rankById,
  };
}

describe('remapCursorIdentity', () => {
  it('follows cursor and anchor to their new ranks across a reorder', () => {
    // prev window [a,b,c] @0 -> next window [c,a,b] @0 (a: 0->1, b: 1->2, c: 2->0)
    const { prevIdByRank, nextRankById } = maps(['a', 'b', 'c'], 0, ['c', 'a', 'b'], 0);
    const res = remapCursorIdentity({ cursor: 0, anchor: 1 }, prevIdByRank, nextRankById, 3);
    expect(res.cursor).toBe(1); // a moved 0->1
    expect(res.cursorChanged).toBe(true);
    expect(res.anchor).toBe(2); // b moved 1->2
  });

  it('leaves an off-window cursor and anchor (untracked rank) completely alone', () => {
    const { prevIdByRank, nextRankById } = maps(['a', 'b'], 0, ['a', 'b'], 0);
    const res = remapCursorIdentity({ cursor: 99, anchor: 99 }, prevIdByRank, nextRankById, 2);
    expect(res.cursor).toBe(99);
    expect(res.cursorChanged).toBe(false);
    expect(res.anchor).toBe(99);
  });

  it('clamps the cursor into [0, count-1] when its id vanished', () => {
    // cursor at rank 5 (id 'x') vanishes; count shrinks to 3 -> clamp to 2.
    const { prevIdByRank, nextRankById } = maps(['x', 'y', 'z'], 5, ['y', 'z', 'w'], 0);
    const res = remapCursorIdentity({ cursor: 5, anchor: 0 }, prevIdByRank, nextRankById, 3);
    expect(res.cursor).toBe(2); // clamp(5, 0, 2)
    expect(res.cursorChanged).toBe(true);
  });

  it('clamps the cursor to 0 when count is 0 (empty result)', () => {
    const { prevIdByRank, nextRankById } = maps(['x'], 0, [], 0);
    const res = remapCursorIdentity({ cursor: 0, anchor: 0 }, prevIdByRank, nextRankById, 0);
    expect(res.cursor).toBe(0); // clamp(0, 0, max(0, -1)=0)
  });

  it('remaps the anchor independently of the cursor in the same call', () => {
    // cursor id 'a' vanishes -> clamp; anchor id 'b' follows to a new rank. Different outcomes.
    const { prevIdByRank, nextRankById } = maps(['a', 'b'], 0, ['b'], 0);
    const res = remapCursorIdentity({ cursor: 0, anchor: 1 }, prevIdByRank, nextRankById, 1);
    expect(res.cursor).toBe(0); // clamp(0,0,0) — 'a' gone
    expect(res.anchor).toBe(0); // 'b' followed 1 -> 0
  });

  it('leaves the anchor put when its id vanished (no clamp fallback for anchor)', () => {
    const { prevIdByRank, nextRankById } = maps(['a', 'b'], 0, ['a'], 0);
    const res = remapCursorIdentity({ cursor: 0, anchor: 1 }, prevIdByRank, nextRankById, 1);
    expect(res.anchor).toBe(1); // 'b' gone, anchor untouched — no clamp
  });

  it('reports no change when nothing moved', () => {
    const { prevIdByRank, nextRankById } = maps(['a', 'b', 'c'], 0, ['a', 'b', 'c'], 0);
    const res = remapCursorIdentity({ cursor: 1, anchor: 2 }, prevIdByRank, nextRankById, 3);
    expect(res.cursorChanged).toBe(false);
    expect(res.cursor).toBe(1);
    expect(res.anchor).toBe(2);
  });
});

/** A window of ids at `start`, cut from a result of `count` rows. */
const win = (ids: ReadonlyArray<string | null>, start: number, count: number) =>
  windowIdentity(ids, start, count, rowId);
const picked = (
  ids: Record<string, number | null>,
  ranks: SelectionModel['ranks'] = []
): SelectionModel => ({
  all: false,
  ids: new Map(Object.entries(ids)),
  ranks,
});

describe('holdsWholeResult / positionsShifted', () => {
  it('a window is the whole result only from rank 0 with a row at every rank', () => {
    expect(holdsWholeResult(win(['a', 'b'], 0, 2))).toBe(true);
    expect(holdsWholeResult(win(['a', 'b', null], 0, 2))).toBe(true); // a tombstone past the end
    expect(holdsWholeResult(win(['a', null], 0, 2))).toBe(false); // an unhydrated rank
    expect(holdsWholeResult(win(['a', 'b'], 0, 3))).toBe(false);
    expect(holdsWholeResult(win(['b', 'c'], 1, 3))).toBe(false);
  });

  it('a scroll over unchanged data shows no shift; a count change, a move or a lost row does', () => {
    const before = win(['a', 'b', 'c'], 0, 50);
    expect(positionsShifted(before, win(['b', 'c', 'd'], 1, 50))).toBe(false);
    expect(positionsShifted(before, win(['x', 'y'], 30, 50))).toBe(false);
    expect(positionsShifted(before, win(['a', 'b', 'c'], 0, 51))).toBe(true);
    expect(positionsShifted(before, win(['b', 'a', 'c'], 0, 50))).toBe(true);
    expect(positionsShifted(before, win(['a', 'x', 'c'], 0, 50))).toBe(true);
  });
});

describe('trackSelection', () => {
  it('keeps a selected id whose row was pushed out of the window by an insert', () => {
    // t0..t3 windowed of 100; an insert above shifts everything down one; t3 leaves the window.
    const res = trackSelection(
      picked({ t1: 1, t3: 3 }),
      win(['t0', 't1', 't2', 't3'], 0, 100),
      win(['new', 't0', 't1', 't2'], 0, 101)
    );
    expect(res.changed).toBe(true);
    expect([...res.selection.ids]).toEqual([
      ['t1', 2],
      ['t3', null], // still selected; its rank is no longer known
    ]);
  });

  it('keeps an off-window id through a patch it cannot see, forgetting only its rank', () => {
    const res = trackSelection(
      picked({ t2: 2 }),
      win(['t50', 't51'], 50, 100),
      win(['t49', 't50'], 50, 101)
    );
    expect([...res.selection.ids]).toEqual([['t2', null]]);
  });

  it('keeps an off-window id and its rank across a plain scroll', () => {
    const sel = picked({ t2: 2 });
    const res = trackSelection(sel, win(['t0', 't1', 't2'], 0, 100), win(['t50', 't51'], 50, 100));
    expect(res.changed).toBe(false);
    expect(res.selection).toBe(sel);
  });

  it('drops an id only when the window holds the whole result without it', () => {
    const sel = picked({ b: 1, z: 40 });
    const partial = trackSelection(sel, win(['a', 'b', 'c'], 0, 3), win(['a', 'c'], 0, 50));
    expect([...partial.selection.ids.keys()]).toEqual(['b', 'z']);
    const whole = trackSelection(sel, win(['a', 'b', 'c'], 0, 3), win(['a', 'c'], 0, 2));
    expect([...whole.selection.ids]).toEqual([]);
    expect(whole.changed).toBe(true);
  });

  it('forgets a kept rank another row now occupies', () => {
    const res = trackSelection(
      picked({ t9: 9 }),
      win(['t20', 't21'], 20, 100),
      win(['t8', 'x', 't10'], 8, 100)
    );
    expect([...res.selection.ids]).toEqual([['t9', null]]);
  });

  it('turns a rank picked before its row loaded into that row id, and drops it past the end', () => {
    const resolved = trackSelection(
      picked({}, [5, 6, 7, 8]),
      win([], 0, 10),
      win(['f', 'g'], 5, 10)
    );
    expect([...resolved.selection.ids]).toEqual([['f', 5]]);
    expect(resolved.selection.ranks).toEqual([7, 8]);
    const gone = trackSelection(picked({}, [7, 8]), win([], 0, 10), win(['a'], 0, 6));
    expect(gone.selection.ranks).toEqual([]);
    expect(gone.changed).toBe(true);
  });
});

describe('trackSelection with a range of rows that are not loaded', () => {
  it('gives the loaded rows an id and keeps the ranks around them, up to the end of the result', () => {
    const range = picked({}, [10, 1_000_000]);
    const res = trackSelection(range, win([], 0, 1_000_000), win(['a', null, 'b'], 50, 900_000));
    expect([...res.selection.ids]).toEqual([
      ['a', 50],
      ['b', 52],
    ]);
    expect(res.selection.ranks).toEqual([10, 50, 51, 52, 53, 900_000]);
    const elsewhere = trackSelection(range, win([], 0, 1_000_000), win(['a'], 0, 1_000_000));
    expect(elsewhere).toEqual({ changed: false, selection: range });
  });
});

describe('remapEditingIdentity', () => {
  it('moves the editor to the row new rank, keeping its column', () => {
    const { prevIdByRank, nextRankById } = maps(['a', 'b'], 0, ['b', 'a'], 0);
    const res = remapEditingIdentity({ columnKey: 'title', rank: 0 }, prevIdByRank, nextRankById);
    expect(res).toEqual({ action: 'move', rank: 1 }); // 'a' moved 0 -> 1
  });

  it('closes the editor when the edited row id vanished', () => {
    const { prevIdByRank, nextRankById } = maps(['a', 'b'], 0, ['b'], 0);
    const res = remapEditingIdentity({ columnKey: 'title', rank: 0 }, prevIdByRank, nextRankById);
    expect(res).toEqual({ action: 'close' }); // 'a' gone
  });

  it('keeps (does not close) the editor when its rank names no tracked id (off-window)', () => {
    const { prevIdByRank, nextRankById } = maps(['a', 'b'], 0, ['a', 'b'], 0);
    const res = remapEditingIdentity({ columnKey: 'title', rank: 99 }, prevIdByRank, nextRankById);
    expect(res).toEqual({ action: 'keep' });
  });

  it('keeps the editor when the row stayed at the same rank', () => {
    const { prevIdByRank, nextRankById } = maps(['a', 'b'], 0, ['a', 'b'], 0);
    const res = remapEditingIdentity({ columnKey: 'title', rank: 1 }, prevIdByRank, nextRankById);
    expect(res).toEqual({ action: 'keep' }); // 'b' still at rank 1
  });

  it('keeps when there is no open editor', () => {
    const { prevIdByRank, nextRankById } = maps(['a'], 0, ['a'], 0);
    expect(remapEditingIdentity(null, prevIdByRank, nextRankById)).toEqual({ action: 'keep' });
  });
});
