import { describe, expect, it } from 'vitest';
import { diffWindows } from './delta.js';
import type { ProjectionResult } from '@statebloom/boundaries';

type R = { id: string; n: number };
const win = (
  start: number,
  ids: ReadonlyArray<[string, number]>,
  count: number
): ProjectionResult<R> => ({
  rows: ids.map(([id, n]) => ({ id, n })),
  start,
  count,
});

describe('diffWindows', () => {
  it('returns null (no-op) when nothing changed', () => {
    const a = win(
      0,
      [
        ['a', 1],
        ['b', 2],
      ],
      2
    );
    expect(diffWindows(a, a, (x, y) => x.id === y.id && x.n === y.n)).toBeNull();
  });

  it('returns a patch for a single changed row', () => {
    const a = win(
      0,
      [
        ['a', 1],
        ['b', 2],
      ],
      2
    );
    const b = win(
      0,
      [
        ['a', 1],
        ['b', 9],
      ],
      2
    );
    const delta = diffWindows(a, b, (x, y) => x.id === y.id && x.n === y.n);
    expect(delta).toEqual({
      type: 'patch',
      changes: [{ pos: 1, row: { id: 'b', n: 9 } }],
      count: 2,
    });
  });

  it('returns a reset when the window start or length changes', () => {
    const a = win(0, [['a', 1]], 1);
    const b = win(5, [['z', 1]], 10);
    expect(diffWindows(a, b, (x, y) => x.id === y.id && x.n === y.n)?.type).toBe('reset');
  });
});
