import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { coalesce } from './coalesce.js';
import { applyDeltaToWindow, type WindowState } from './window-state.js';

interface Row {
  id: string;
}
type D = ProjectionDelta<Row>;

const reset = (start: number, rows: Row[], count: number): D => ({
  type: 'reset',
  result: { rows, start, count },
});
const patch = (changes: Array<{ pos: number; row: Row | null }>, count: number): D => ({
  type: 'patch',
  changes,
  count,
});
const count = (n: number): D => ({ type: 'count', count: n });
const windowD = (start: number, rows: Row[]): D => ({ type: 'window', start, rows });

describe('coalesce (per-frame delta backpressure)', () => {
  it('returns null for an empty batch (noop)', () => {
    expect(coalesce<Row>([])).toBeNull();
  });

  it('passes a single delta through unchanged', () => {
    const d = patch([{ pos: 1, row: { id: 'a' } }], 5);
    expect(coalesce([d])).toEqual(d);
  });

  it('merges consecutive patches, latest row per position wins, keeps latest count', () => {
    const merged = coalesce([
      patch([{ pos: 1, row: { id: 'a' } }], 10),
      patch(
        [
          { pos: 2, row: { id: 'b' } },
          { pos: 1, row: { id: 'a2' } },
        ],
        11
      ),
    ]);
    expect(merged).toEqual(
      patch(
        [
          { pos: 1, row: { id: 'a2' } },
          { pos: 2, row: { id: 'b' } },
        ],
        11
      )
    );
  });

  it('emits a count-only delta when only counts arrive', () => {
    expect(coalesce([count(3), count(7)])).toEqual(count(7));
  });

  it('collapses to the latest reset, applying deltas that follow it', () => {
    const merged = coalesce([
      patch([{ pos: 0, row: { id: 'stale' } }], 1), // before reset → discarded
      reset(0, [{ id: 'a' }, { id: 'b' }], 2),
      patch([{ pos: 1, row: { id: 'B' } }], 2),
      count(2),
    ]);
    expect(merged).toEqual(reset(0, [{ id: 'a' }, { id: 'B' }], 2));
  });

  it('a later reset supersedes everything before it', () => {
    const r = reset(0, [{ id: 'x' }], 1);
    expect(
      coalesce([patch([{ pos: 0, row: { id: 'old' } }], 9), windowD(0, [{ id: 'w' }]), r])
    ).toEqual(r);
  });

  it('keeps the latest window when only windows arrive', () => {
    const w2 = windowD(5, [{ id: 'n' }]);
    expect(coalesce([windowD(0, [{ id: 'o' }]), w2])).toEqual(w2);
  });

  // A window mixed with patch/count coalesces to a `reset`, not a `patch`: a patch cannot carry the
  // window's start move, so the burst is folded through `applyDeltaToWindow` and emitted as a reset.
  // Arrival order is honoured (the later delta wins at the positions it covers); it is carried on
  // the reset's folded result.
  it('a window arriving after a patch wins at the positions it covers (arrival order)', () => {
    const merged = coalesce([
      patch([{ pos: 0, row: { id: 'stale' } }], 5), // arrived first
      windowD(0, [{ id: 'fresh' }]), // arrived second — newer, should win at pos 0
    ]);
    expect(merged).toEqual({
      type: 'reset',
      result: { rows: [{ id: 'fresh' }], start: 0, count: 5 },
    });
  });

  it('a patch arriving after a window wins at the positions it touches', () => {
    const merged = coalesce([
      windowD(0, [{ id: 'old' }, { id: 'keep' }]), // arrived first, covers pos 0-1
      patch([{ pos: 0, row: { id: 'new' } }], 9), // arrived second, only touches pos 0
    ]);
    expect(merged).toEqual({
      type: 'reset',
      result: { rows: [{ id: 'new' }, { id: 'keep' }], start: 0, count: 9 },
    });
  });

  it('a null patch folded after a reset nulls the row instead of leaving it stale', () => {
    const merged = coalesce([
      reset(0, [{ id: 'a' }], 1),
      patch([{ pos: 0, row: null }], 0), // row evicted right after the reset
    ]);
    expect(merged).toEqual({ type: 'reset', result: { rows: [null], start: 0, count: 0 } });
  });

  it('folds a window+patch burst into a reset so the moved window start is not discarded', () => {
    const x = { id: 'x' };
    const y = { id: 'y' };
    const z = { id: 'z' };
    // The window moves start 0 → 5; the patch overwrites pos 5 (window idx 0). Flattening this to a
    // patch would drop the start move (positions land out-of-window on the renderer's old start).
    const merged = coalesce([windowD(5, [x, y]), patch([{ pos: 5, row: z }], 10)]);
    expect(merged).toEqual({ type: 'reset', result: { rows: [z, y], start: 5, count: 10 } });
  });

  it.each([
    ['only windows', [windowD(0, [{ id: 'a' }]), windowD(1, [{ id: 'b' }])], 0],
    [
      'a window among patches and counts',
      [patch([{ pos: 0, row: null }], 3), windowD(1, [{ id: 'b' }]), count(4)],
      0,
    ],
    ['only patches', [patch([{ pos: 0, row: null }], 3), patch([{ pos: 1, row: null }], 3)], 2],
  ])('puts a row into a map only without a window: %s', (_name, burst, entries) => {
    const set = vi.spyOn(Map.prototype, 'set');
    coalesce(burst);
    const { length } = set.mock.calls;
    set.mockRestore();
    expect(length).toBe(entries);
  });
});

// Equivalence property: the shared `applyDeltaToWindow` reducer backs both `coalesce`'s reset-fold
// and `VirtualList.apply()`. This guards against a hand-copied fold drifting from `apply()`'s real,
// one-delta-at-a-time semantics. It lives in this file because it exercises `coalesce`'s own
// reset-fold branch directly and reuses this file's `reset`/`patch`/`count`/`windowD` builders.
describe('coalesce ⇔ applyDeltaToWindow equivalence', () => {
  const rowArb: fc.Arbitrary<Row> = fc.record({ id: fc.string({ minLength: 1, maxLength: 4 }) });

  const resetArb: fc.Arbitrary<D> = fc.record({
    type: fc.constant('reset' as const),
    result: fc.record({
      start: fc.integer({ min: 0, max: 4 }),
      rows: fc.array(rowArb, { maxLength: 6 }),
      count: fc.integer({ min: 0, max: 20 }),
    }),
  });
  const windowArb: fc.Arbitrary<D> = fc.record({
    type: fc.constant('window' as const),
    start: fc.integer({ min: 0, max: 4 }),
    rows: fc.array(rowArb, { maxLength: 6 }),
  });
  const patchArb: fc.Arbitrary<D> = fc.record({
    type: fc.constant('patch' as const),
    changes: fc.array(
      fc.record({
        pos: fc.integer({ min: -2, max: 8 }),
        row: fc.option(rowArb, { nil: null }),
      }),
      { maxLength: 5 }
    ),
    count: fc.integer({ min: 0, max: 20 }),
  });
  const countArb: fc.Arbitrary<D> = fc.record({
    type: fc.constant('count' as const),
    count: fc.integer({ min: 0, max: 20 }),
  });
  const anyDeltaArb: fc.Arbitrary<D> = fc.oneof(resetArb, windowArb, patchArb, countArb);
  const tailDeltaArb: fc.Arbitrary<D> = fc.oneof(windowArb, patchArb, countArb);

  // A random prefix (which may or may not contain resets; coalesce must discard all of it either
  // way), a guaranteed reset, then a random tail of window/patch/count deltas with random
  // positions and values.
  const burstWithResetArb: fc.Arbitrary<D[]> = fc
    .tuple(
      fc.array(anyDeltaArb, { maxLength: 4 }),
      resetArb,
      fc.array(tailDeltaArb, { maxLength: 6 })
    )
    .map(([prefix, reset, tail]) => [...prefix, reset, ...tail]);

  it('coalesce(burst) matches folding the same burst through applyDeltaToWindow, for any burst containing a reset', () => {
    fc.assert(
      fc.property(burstWithResetArb, (burst) => {
        const initial: WindowState<Row> = { count: 0, rows: [], start: 0 };
        const folded = burst.reduce(applyDeltaToWindow, initial);
        const merged = coalesce(burst);
        expect(merged).toEqual({
          type: 'reset',
          result: { rows: folded.rows, start: folded.start, count: folded.count },
        });
      })
    );
  });

  // The same equivalence must hold for a reset-free burst applied to a non-empty starting window. A
  // reset-free burst can coalesce to a window / patch / count / reset (or null), so the general
  // equivalence is stated against the shared reducer rather than a fixed output shape: applying
  // `coalesce(burst)` to the initial state must land exactly where folding the raw burst
  // delta-by-delta does. This catches a dropped start move: coalescing a window+patch burst to a
  // `patch` would keep the initial start and lose the window's start move.
  const initialStateArb: fc.Arbitrary<WindowState<Row>> = fc.record({
    count: fc.integer({ min: 0, max: 20 }),
    rows: fc.array(rowArb, { maxLength: 6 }),
    start: fc.integer({ min: 0, max: 4 }),
  });
  const resetFreeBurstArb: fc.Arbitrary<D[]> = fc.array(tailDeltaArb, {
    minLength: 1,
    maxLength: 8,
  });

  it('coalesce(burst) applied to any state matches folding the reset-free burst delta-by-delta', () => {
    fc.assert(
      fc.property(initialStateArb, resetFreeBurstArb, (initial, burst) => {
        const folded = burst.reduce(applyDeltaToWindow, initial);
        const merged = coalesce(burst);
        if (merged === null) {
          // A no-op coalesce must correspond to the burst leaving the state untouched.
          expect(folded).toEqual(initial);
        } else {
          expect(applyDeltaToWindow(initial, merged)).toEqual(folded);
        }
      })
    );
  });
});
