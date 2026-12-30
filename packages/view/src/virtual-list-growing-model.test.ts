// The model of rows that grow must answer as a plain list of heights would, whatever was measured.
import { describe, expect, it } from 'vitest';
import { growingRows } from './virtual-list-growing-model.js';

/** The same answers from an array, one row at a time. */
function plain(heights: ReadonlyArray<number | null>, estimate: number) {
  const known = heights.filter((height) => height !== null);
  const average =
    known.length === 0
      ? estimate
      : Math.round(known.reduce((sum, height) => sum + height, 0) / known.length);
  const heightOf = (rank: number): number => heights[rank] ?? average;
  const offsetOf = (rank: number): number => {
    let sum = 0;
    for (let i = 0; i < rank; i++) sum += heightOf(i);
    return sum;
  };
  const rankAt = (offset: number): number => {
    let rank = 0;
    while (offsetOf(rank + 1) <= offset) rank++;
    return rank;
  };
  return { heightOf, offsetOf, rankAt };
}

describe('growingRows', () => {
  it.each([0, 1, 2, 7, 64, 101])('agrees with a list of %i heights', (count) => {
    let seed = 7;
    const next = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below;
    const heights: Array<number | null> = Array.from({ length: count }, () => null);
    const rows = growingRows(count, 40);
    for (let round = 0; round < 12; round++) {
      for (let i = 0; i < Math.min(count, 9); i++) {
        const rank = next(count);
        const height = 1 + next(200);
        heights[rank] = height;
        rows.measure(rank, height);
      }
      rows.average();
      const expected = plain(heights, 40);
      // Past the end too: rows can still be added.
      for (let rank = 0; rank < count + 3; rank++) {
        const top = expected.offsetOf(rank);
        const height = expected.heightOf(rank);
        expect(rows.offsetOf(rank)).toBe(top);
        expect(rows.heightOf(rank)).toBe(height);
        expect(rows.isMeasured(rank)).toBe((heights[rank] ?? null) !== null);
        for (const into of [0, 0.5, height - 0.5]) expect(rows.rankAt(top + into)).toBe(rank);
      }
    }
  });

  it('counts the rows that fill a height after a row', () => {
    const rows = growingRows(5, 10);
    [100, 10, 20, 30, 40].forEach((height, rank) => rows.measure(rank, height));
    // After row 0: 10, 20 and 30 make 60.
    expect([1, 10, 11, 30, 31, 60].map((height) => rows.rowsIn(height, 0))).toEqual([
      1, 1, 2, 2, 3, 3,
    ]);
  });

  it('stays exact with 1,000,000 rows', () => {
    const COUNT = 1_000_000;
    const rows = growingRows(COUNT, 40);
    for (let rank = 0; rank < COUNT; rank++) rows.measure(rank, 5000 + (rank % 3));
    rows.average();
    // The first 999,999 rows are whole rounds of 5000, 5001 and 5002.
    expect(rows.offsetOf(COUNT)).toBe(5001 * 999_999 + 5000);
    expect(rows.heightOf(COUNT - 1)).toBe(5000);
    expect(rows.rankAt(rows.offsetOf(765_432))).toBe(765_432);
  });
});
