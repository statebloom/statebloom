// Sets of ranks as ranges, so that a selection of a million rows that were never loaded is two numbers.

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

/** The set with `rank` put in, or taken out when it was in: each of its two edges appears or goes. */
export function toggleRank(ranges: RankRanges, rank: number): RankRanges {
  const own = [rank, rank + 1];
  return [
    ...ranges.filter((edge) => !own.includes(edge)),
    ...own.filter((edge) => !ranges.includes(edge)),
  ].sort((a, b) => a - b);
}
