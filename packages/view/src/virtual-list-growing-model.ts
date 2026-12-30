// The row model of rows that grow: each measured row has its own height, and every other row counts with the
// average of those measured.
//
// A sum over the rows before a rank is asked for on every scroll and changes with every row measured, so
// the heights are in a binary indexed tree: both take a step per bit of the rank. An entry is one number of
// 8 bytes that holds two sums, how many of its rows are measured and how high these are together. With both,
// a new average reaches every offset without touching the tree.
import type { RowModel } from './virtual-list-layout.js';

/** One measured row in an entry. The pixels are below it, for up to 8,589,934,591 of them, and both sums
 * fit the 53 bits of a number up to 1,000,000 rows (`MAX_GROWING_ROWS`). */
const ONE_ROW = 2 ** 33;

export interface GrowingRows extends RowModel {
  /** Let the rows not measured have the average height of the others from now on. */
  average(): void;
  /** Whether the row at `rank` has been measured. */
  isMeasured(rank: number): boolean;
  /** The row at `rank` was measured: whole pixels, at least one. */
  measure(rank: number, height: number): void;
}

/** `count` rows, each `estimate` pixels high until rows are measured. */
export function growingRows(count: number, estimate: number): GrowingRows {
  // The entry at `i` covers as many rows, up to the one before rank `i`, as the lowest set bit of `i` says.
  const tree = new Float64Array(count + 1);
  const highestBit = count === 0 ? 0 : 2 ** Math.floor(Math.log2(count));

  /** Both sums over the rows before `rank`. */
  const before = (rank: number): number => {
    let sum = 0;
    for (let i = rank; i > 0; i -= i & -i) sum += tree[i]!;
    return sum;
  };
  /** The height of `rows` rows with the sums `sum`. */
  const heightIn = (sum: number, rows: number): number =>
    (sum % ONE_ROW) + (rows - Math.floor(sum / ONE_ROW)) * estimate;
  /** The entry of one row: 0 while it is not measured. */
  const entryOf = (rank: number): number => (rank < count ? before(rank + 1) - before(rank) : 0);

  const offsetOf = (rank: number): number =>
    heightIn(before(Math.min(rank, count)), Math.min(rank, count)) +
    Math.max(0, rank - count) * estimate;

  const rankAt = (offset: number): number => {
    let rank = 0;
    let rest = Math.max(0, offset);
    for (let step = highestBit; step >= 1; step /= 2) {
      if (rank + step > count) continue;
      const height = heightIn(tree[rank + step]!, step);
      if (height > rest) continue;
      rank += step;
      rest -= height;
    }
    // Past the last row there may be others soon, as with rows of one height.
    return rank < count ? rank : count + Math.floor(rest / estimate);
  };

  return {
    average() {
      const sum = before(count);
      if (sum > 0) estimate = Math.max(1, Math.round((sum % ONE_ROW) / Math.floor(sum / ONE_ROW)));
    },
    heightOf: (rank) => entryOf(rank) % ONE_ROW || estimate,
    isMeasured: (rank) => entryOf(rank) > 0,
    measure(rank, height) {
      const change = ONE_ROW + height - entryOf(rank);
      if (change === 0) return;
      for (let i = rank + 1; i <= count; i += i & -i) tree[i]! += change;
    },
    offsetOf,
    rankAt,
    rowsIn(height, from) {
      const end = offsetOf(from + 1) + height;
      const last = rankAt(end);
      return last - from - (offsetOf(last) < end ? 0 : 1);
    },
  };
}
