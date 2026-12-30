import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  countRanks,
  fromRanges,
  hasRank,
  listRanks,
  type RankRanges,
  ranksBefore,
  takeRanks,
  toggleRanks,
  toRanges,
} from './virtual-list-ranks.js';

describe('a set of ranks as ranges', () => {
  it('holds what a Set does after any toggles, and no edge twice', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(12), { maxLength: 40 }), (toggled) => {
        let ranges: RankRanges = [3, 7];
        const set = new Set([3, 4, 5, 6]);
        for (const rank of toggled) {
          ranges = toggleRanks(ranges, rank, rank + 1);
          if (!set.delete(rank)) set.add(rank);
        }
        const ranks = [...set].toSorted((a, b) => a - b);
        expect(listRanks(ranges)).toEqual(ranks);
        expect(countRanks(ranges)).toBe(set.size);
        for (let rank = 0; rank < 14; rank++) expect(hasRank(ranges, rank)).toBe(set.has(rank));
        expect(new Set(ranges).size).toBe(ranges.length);
        const others = Array.from({ length: 14 }, (_, rank) => rank).filter((r) => !set.has(r));
        expect(listRanks(toggleRanks(ranges, 0, 14))).toEqual(others);
        const even = (rank: number): boolean => rank % 2 === 0;
        expect(listRanks(takeRanks(ranges, 3, 9, even))).toEqual(
          ranks.filter((rank) => rank < 3 || rank >= 9 || !even(rank))
        );
      })
    );
  });

  it('joins and splits ranges', () => {
    expect(toggleRanks([2, 5, 6, 9], 5, 6)).toEqual([2, 9]);
    expect(toggleRanks([2, 9], 5, 6)).toEqual([2, 5, 6, 9]);
    expect(toggleRanks([5, 6], 5, 6)).toEqual([]);
  });

  it('has a start and an end for each range', () => {
    expect(toRanges([2, 5, 8, 9])).toEqual([
      { end: 5, start: 2 },
      { end: 9, start: 8 },
    ]);
    expect(toRanges(takeRanks(toggleRanks([], 0, 0), 0, 0, () => true))).toEqual([]);
  });

  it('is read from ranges in any order, also from ones that overlap or touch', () => {
    const edges: RankRanges = [2, 5, 8, 9];
    expect(fromRanges(toRanges(edges).reverse())).toEqual(edges);
    const overlapping = [
      { end: 9, start: 6 },
      { end: 6, start: 2 },
      { end: 8, start: 7 },
    ];
    expect(fromRanges(overlapping)).toEqual([2, 9]);
    expect(fromRanges([])).toEqual([]);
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
