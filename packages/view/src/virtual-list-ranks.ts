// Sets of ranks as ranges, so that a selection of a million rows that were never loaded is two numbers.
import type { SelectedRange } from './virtual-list-types.js';

/**
 * A set of ranks, as the edges where membership changes, ascending: the ranks from the first edge up to
 * the second are in it, those from there up to the third are not, and so on. `[2, 5, 9, 10]` is the ranks
 * 2, 3, 4 and 9.
 */
export type RankRanges = readonly number[];

/** Whether `rank` is in the set: an odd number of edges is at or before it. */
export function hasRank(ranges: RankRanges, rank: number): boolean {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (ranges[middle]! <= rank) low = middle + 1;
    else high = middle;
  }
  return low % 2 === 1;
}

/** How many ranks are in the set. */
export function countRanks(ranges: RankRanges): number {
  return ranges.reduce((sum, edge, i) => (i % 2 === 0 ? sum - edge : sum + edge), 0);
}

/** Every rank in the set, ascending: an entry for each, for a caller that must have them one by one. */
export function listRanks(ranges: RankRanges): number[] {
  const ranks: number[] = [];
  for (let i = 0; i < ranges.length; i += 2) {
    for (let rank = ranges[i]!; rank < ranges[i + 1]!; rank++) ranks.push(rank);
  }
  return ranks;
}

/** The ranks of the set that are lower than `end`; the set itself when all are. */
export function ranksBefore(ranges: RankRanges, end: number): RankRanges {
  if ((ranges.at(-1) ?? 0) <= end) return ranges;
  const edges = ranges.filter((edge) => edge < end);
  return edges.length % 2 === 0 ? edges : [...edges, end];
}

/**
 * The set with the ranks from `start` up to `end` put in where they are out, and taken out where they are
 * in: each of the two edges appears or goes. From 0 to the count of the result it gives all other ranks.
 */
export function toggleRanks(ranges: RankRanges, start: number, end: number): RankRanges {
  const own = [start, end];
  return [
    ...ranges.filter((edge) => !own.includes(edge)),
    ...own.filter((edge) => !ranges.includes(edge)),
  ].sort((a, b) => a - b);
}

/** The set without the ranks that `take` accepts. It is asked, in order, for those from `start` up to `end`. */
export function takeRanks(
  ranges: RankRanges,
  start: number,
  end: number,
  take: (rank: number) => boolean
): RankRanges {
  const left: number[] = [];
  for (let i = 0; i < ranges.length; i += 2) {
    let from = ranges[i]!;
    const to = ranges[i + 1]!;
    for (let rank = Math.max(from, start); rank < Math.min(to, end); rank++) {
      if (!take(rank)) continue;
      if (from < rank) left.push(from, rank);
      from = rank + 1;
    }
    if (from < to) left.push(from, to);
  }
  return left;
}

/** The set that ranges from outside the list name, which may be unordered or overlap. */
export function fromRanges(ranges: readonly SelectedRange[]): RankRanges {
  const edges: number[] = [];
  for (const { end, start } of [...ranges].sort((a, b) => a.start - b.start)) {
    if (start <= edges.at(-1)!) edges.push(Math.max(edges.pop()!, end));
    else edges.push(start, end);
  }
  return edges;
}

/** The set as `onSelectionChange` reports it. */
export function toRanges(ranges: RankRanges): SelectedRange[] {
  return ranges.flatMap((start, i) => (i % 2 === 0 ? [{ end: ranges[i + 1]!, start }] : []));
}
