import { describe, expect, it } from 'vitest';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { applyDeltaToWindow, type WindowState } from './window-state.js';

interface Row {
  id: string;
}
type D = ProjectionDelta<Row>;

const state = (start: number, rows: Array<Row | null>, count: number): WindowState<Row> => ({
  count,
  rows,
  start,
});
const reset = (start: number, rows: Row[], count: number): D => ({
  kind: 'reset',
  result: { rows, start, count },
});
const patch = (changes: Array<{ pos: number; row: Row | null }>, count: number): D => ({
  kind: 'patch',
  changes,
  count,
});
const count = (n: number): D => ({ kind: 'count', count: n });
const windowD = (start: number, rows: Row[]): D => ({ kind: 'window', start, rows });

describe('applyDeltaToWindow (shared window arithmetic)', () => {
  it('reset fully replaces start/rows/count', () => {
    const initial = state(3, [{ id: 'stale' }], 1);
    const next = applyDeltaToWindow(initial, reset(0, [{ id: 'a' }, { id: 'b' }], 2));
    expect(next).toEqual(state(0, [{ id: 'a' }, { id: 'b' }], 2));
  });

  it('patch writes at the correct in-window offset and updates count', () => {
    const initial = state(10, [{ id: 'a' }, { id: 'b' }, { id: 'c' }], 3);
    const next = applyDeltaToWindow(initial, patch([{ pos: 11, row: { id: 'B' } }], 9));
    expect(next).toEqual(state(10, [{ id: 'a' }, { id: 'B' }, { id: 'c' }], 9));
  });

  it('drops a patch change below the window (idx < 0)', () => {
    const initial = state(10, [{ id: 'a' }, { id: 'b' }], 5);
    const next = applyDeltaToWindow(initial, patch([{ pos: 5, row: { id: 'nope' } }], 5));
    expect(next).toEqual(initial);
  });

  it('drops a patch change past the window (idx >= rows.length)', () => {
    const initial = state(0, [{ id: 'a' }, { id: 'b' }], 5);
    const next = applyDeltaToWindow(initial, patch([{ pos: 5, row: { id: 'nope' } }], 5));
    expect(next).toEqual({ ...initial, count: 5 });
  });

  it('writes a null tombstone through unfiltered', () => {
    const initial = state(0, [{ id: 'a' }], 1);
    const next = applyDeltaToWindow(initial, patch([{ pos: 0, row: null }], 0));
    expect(next).toEqual(state(0, [null], 0));
  });

  it('count-only delta updates count and leaves rows/start untouched', () => {
    const initial = state(4, [{ id: 'a' }], 1);
    const next = applyDeltaToWindow(initial, count(7));
    expect(next).toEqual(state(4, [{ id: 'a' }], 7));
  });

  it('window delta replaces rows/start but leaves count untouched', () => {
    const initial = state(0, [{ id: 'old' }], 42);
    const next = applyDeltaToWindow(initial, windowD(5, [{ id: 'n' }]));
    expect(next).toEqual(state(5, [{ id: 'n' }], 42));
  });

  it('never mutates the input state’s rows array', () => {
    const rows: Array<Row | null> = [{ id: 'a' }];
    const initial = state(0, rows, 1);
    applyDeltaToWindow(initial, patch([{ pos: 0, row: { id: 'b' } }], 1));
    expect(rows).toEqual([{ id: 'a' }]);
  });
});
