import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  countRanks,
  hasRank,
  listRanks,
  type RankRanges,
  ranksBefore,
  toggleRank,
} from './vlist-ranks.js';

describe('a set of ranks as ranges', () => {
  it('holds what a Set does after any toggles, and no edge twice', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(12), { maxLength: 40 }), (toggled) => {
        let ranges: RankRanges = [3, 7];
        const set = new Set([3, 4, 5, 6]);
        for (const rank of toggled) {
          ranges = toggleRank(ranges, rank);
          if (!set.delete(rank)) set.add(rank);
        }
        const ranks = [...set].toSorted((a, b) => a - b);
        expect(listRanks(ranges)).toEqual(ranks);
        expect(countRanks(ranges)).toBe(set.size);
        for (let rank = 0; rank < 14; rank++) expect(hasRank(ranges, rank)).toBe(set.has(rank));
        expect(new Set(ranges).size).toBe(ranges.length);
      })
    );
  });

  it('joins and splits ranges', () => {
    expect(toggleRank([2, 5, 6, 9], 5)).toEqual([2, 9]);
    expect(toggleRank([2, 9], 5)).toEqual([2, 5, 6, 9]);
    expect(toggleRank([5, 6], 5)).toEqual([]);
  });

  it('ends before a rank, inside a range, between two and at an edge', () => {
    const ranges: RankRanges = [2, 5, 8, 9];
    expect([1, 2, 3, 5, 6, 8].map((end) => ranksBefore(ranges, end))).toEqual([
      [],
      [],
      [2, 3],
      [2, 5],
      [2, 5],
      [2, 5],
    ]);
    expect(ranksBefore(ranges, 9)).toBe(ranges);
    expect(ranksBefore([], 0)).toEqual([]);
  });
});
