// Property-based generalization of the virtual list's identity contract:
// virtual-list-identity.test.ts proves `remapCursorIdentity`/`trackSelection`/`remapEditingIdentity`
// against a handful of hand-picked single-delta scenarios. This file drives the same functions
// through arbitrary multi-step live re-rank/insert/remove streams — integrity across an evolving
// window, not just one delta — and checks black-box invariants a caller of the module depends on,
// rather than re-deriving the exact internal formula.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  type EditingRemap,
  type SelectionModel,
  holdsWholeResult,
  remapCursorIdentity,
  remapEditingIdentity,
  trackSelection,
  windowIdentity,
} from './virtual-list-identity.js';

// A row is just its id string — rowId is identity, matching virtual-list-identity.test.ts's convention.
const rowId = (r: string): string => r;

// Small closed universe of ids so windows overlap/reorder/insert/remove against each other often
// enough to be interesting, while keeping shrinking fast.
const POOL = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

/** One window snapshot: an ordered arrangement of a (possibly empty) subset of POOL, plus its
 * render-start offset. Consecutive windows in a stream form one position-changing delta each —
 * covering re-rank (same ids, new order), insert (new ids appear), and remove (ids disappear) in
 * whatever combination the generator lands on. */
const windowArb = fc.tuple(
  fc.uniqueArray(fc.constantFrom(...POOL), { minLength: 0, maxLength: 6 }),
  fc.integer({ min: 0, max: 3 })
);

const streamArb = fc.array(windowArb, { minLength: 2, maxLength: 6 });

describe('property: cursor/anchor identity integrity across a live re-rank/insert/remove stream', () => {
  it('follows, clamps, or passes through the cursor and anchor exactly as the identity contract promises', () => {
    fc.assert(
      fc.property(
        streamArb,
        fc.nat(30), // initial cursor rank (may be in- or off-window)
        fc.nat(30), // initial anchor rank
        (windows, cursorRaw, anchorRaw) => {
          let [prevIds, prevStart] = windows[0] as [ReadonlyArray<string>, number];
          let cursor = cursorRaw;
          let anchor = anchorRaw;

          for (let step = 1; step < windows.length; step++) {
            const [nextIds, nextStart] = windows[step] as [ReadonlyArray<string>, number];
            const { idByRank: prevIdByRank } = windowIdentity(prevIds, prevStart, 0, rowId);
            const { rankById: nextRankById } = windowIdentity(nextIds, nextStart, 0, rowId);
            const cursorId = prevIdByRank.get(cursor);
            const anchorId = prevIdByRank.get(anchor);

            const res = remapCursorIdentity(
              { cursor, anchor },
              prevIdByRank,
              nextRankById,
              nextIds.length
            );

            // ── Cursor: follows its id, or is bounds-clamped, or stays put if untracked ────────
            if (cursorId === undefined) {
              expect(res.cursor).toBe(cursor);
              expect(res.cursorChanged).toBe(false);
            } else {
              const followed = nextRankById.get(cursorId);
              if (followed !== undefined) {
                expect(res.cursor).toBe(followed);
              } else {
                expect(res.cursor).toBeGreaterThanOrEqual(0);
                expect(res.cursor).toBeLessThanOrEqual(Math.max(0, nextIds.length - 1));
              }
            }

            // ── Anchor: follows its id, else stays put untouched (no clamp) ────────────────────
            if (anchorId !== undefined && nextRankById.has(anchorId)) {
              expect(res.anchor).toBe(nextRankById.get(anchorId));
            } else {
              expect(res.anchor).toBe(anchor);
            }

            cursor = res.cursor;
            anchor = res.anchor;
            prevIds = nextIds;
            prevStart = nextStart;
          }
        }
      ),
      { numRuns: 150 }
    );
  });
});

describe('property: id-keyed selection integrity across a live re-rank/insert/remove stream', () => {
  it('never drops a selected id without whole-result evidence, never adds one, and reports only true ranks', () => {
    fc.assert(
      fc.property(
        streamArb,
        fc.nat(10), // result size beyond the window
        fc.uniqueArray(fc.constantFrom(...POOL), { maxLength: 4 }), // initially selected ids
        (windows, extra, selectedIds) => {
          const [firstIds, firstStart] = windows[0] as [ReadonlyArray<string>, number];
          let prev = windowIdentity(
            firstIds,
            firstStart,
            firstStart + firstIds.length + extra,
            rowId
          );
          let sel: SelectionModel = {
            all: false,
            ids: new Map(selectedIds.map((id) => [id, prev.rankById.get(id) ?? null])),
            ranks: [],
          };

          for (let step = 1; step < windows.length; step++) {
            const [ids, start] = windows[step] as [ReadonlyArray<string>, number];
            // Alternate between a result that is exactly this window and one reaching past it.
            const count = start + ids.length + (step % 2 === 0 ? 0 : extra);
            const next = windowIdentity(ids, start, count, rowId);
            const res = trackSelection(sel, prev, next);

            for (const id of sel.ids.keys()) {
              // Dropped only when the new window is the whole result and does not hold the row.
              const gone = holdsWholeResult(next) && !next.rankById.has(id);
              expect(res.selection.ids.has(id)).toBe(!gone);
            }
            for (const id of res.selection.ids.keys()) expect(sel.ids.has(id)).toBe(true);
            for (const [id, rank] of res.selection.ids) {
              // A windowed row reports the rank it holds now; a kept rank never names another
              // row of the window.
              const windowed = next.rankById.get(id);
              if (windowed !== undefined) expect(rank).toBe(windowed);
              else if (rank !== null) expect(next.idByRank.get(rank)).toBeUndefined();
            }

            sel = res.selection;
            prev = next;
          }
        }
      ),
      { numRuns: 150 }
    );
  });
});

describe('property: editing identity integrity across a live re-rank/insert/remove stream', () => {
  it('keeps, moves, or closes the open editor exactly as the identity contract promises, at every step of an arbitrary window stream', () => {
    fc.assert(
      fc.property(
        streamArb,
        fc.nat(30), // initial edit rank
        fc.constantFrom('title', 'status'),
        fc.boolean(), // whether an editor is open at all
        (windows, editRankRaw, columnKey, hasEdit) => {
          let [prevIds, prevStart] = windows[0] as [ReadonlyArray<string>, number];
          let edit: { columnKey: string; rank: number } | null = hasEdit
            ? { columnKey, rank: editRankRaw }
            : null;

          for (let step = 1; step < windows.length; step++) {
            const [nextIds, nextStart] = windows[step] as [ReadonlyArray<string>, number];
            const { idByRank: prevIdByRank } = windowIdentity(prevIds, prevStart, 0, rowId);
            const { rankById: nextRankById } = windowIdentity(nextIds, nextStart, 0, rowId);
            const currentEdit = edit;

            const editId = currentEdit ? prevIdByRank.get(currentEdit.rank) : undefined;
            const res: EditingRemap = remapEditingIdentity(currentEdit, prevIdByRank, nextRankById);

            if (currentEdit === null || editId === undefined) {
              // No open editor, or its rank named no tracked id in the prior window: always kept.
              expect(res).toEqual({ action: 'keep' });
              edit = currentEdit;
            } else if (!nextRankById.has(editId)) {
              // Its row's id vanished from the next window/result set: must close, never guess.
              expect(res).toEqual({ action: 'close' });
              edit = null;
            } else {
              const newRank = nextRankById.get(editId);
              // Still present: 'keep' iff the rank is literally unchanged, else 'move' there —
              // never anything else (e.g. never 'close' while the row still exists).
              expect(res).toEqual(
                newRank === currentEdit.rank
                  ? { action: 'keep' }
                  : { action: 'move', rank: newRank }
              );
              edit =
                res.action === 'move'
                  ? { columnKey: currentEdit.columnKey, rank: res.rank }
                  : currentEdit;
            }

            prevIds = nextIds;
            prevStart = nextStart;
          }
        }
      ),
      { numRuns: 150 }
    );
  });
});

describe('property: idempotence — a no-op delta (identical window) never moves anything', () => {
  it('remapping against an unchanged window is always a true no-op for selection/cursor/anchor', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...POOL), { minLength: 0, maxLength: 6 }),
        fc.integer({ min: 0, max: 3 }),
        fc.nat(30),
        fc.nat(30),
        fc.uniqueArray(fc.constantFrom(...POOL), { maxLength: 4 }),
        (ids, start, cursorRaw, anchorRaw, selectedIds) => {
          const { idByRank, rankById } = windowIdentity(ids, start, 0, rowId);
          const res = remapCursorIdentity(
            { cursor: cursorRaw, anchor: anchorRaw },
            idByRank,
            rankById,
            ids.length
          );
          expect(res.cursor).toBe(cursorRaw);
          expect(res.cursorChanged).toBe(false);
          expect(res.anchor).toBe(anchorRaw);

          const window = windowIdentity(ids, start, start + ids.length + 1, rowId);
          const sel: SelectionModel = {
            all: false,
            ids: new Map(selectedIds.map((id) => [id, rankById.get(id) ?? null])),
            ranks: [],
          };
          const track = trackSelection(sel, window, window);
          expect(track.changed).toBe(false);
          expect(track.selection).toBe(sel);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('remapping the editor against an unchanged window is always "keep"', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...POOL), { minLength: 1, maxLength: 6 }),
        fc.integer({ min: 0, max: 3 }),
        fc.nat(30),
        fc.constantFrom('title', 'status'),
        (ids, start, rankRaw, columnKey) => {
          const { idByRank, rankById } = windowIdentity(ids, start, 0, rowId);
          const res = remapEditingIdentity({ columnKey, rank: rankRaw }, idByRank, rankById);
          expect(res).toEqual({ action: 'keep' });
        }
      ),
      { numRuns: 50 }
    );
  });
});
