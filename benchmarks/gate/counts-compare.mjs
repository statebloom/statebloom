// benchmarks/gate/counts-compare.mjs — how the count gate judges one measurement against another.
// Pure functions, so the gate's negative controls need no browser.

/**
 * The bundle may differ from the baseline by this fraction of it, in either direction. The counts
 * have no tolerance: they are integers the same code reproduces exactly. The gzip size is not quite
 * that, since Node versions bundle different zlib builds, and a gate that failed on every byte of
 * every change to the runtime would be updated without being read.
 */
export const BYTES_TOLERANCE = 0.01;

/** `{ a: { b: 1 } }` as `[['a.b', 1]]`. */
function leaves(value, prefix = '') {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    return typeof child === 'object' && child !== null ? leaves(child, path) : [[path, child]];
  });
}

/**
 * Every difference between two measurements, as lines naming the operation and the counter; empty
 * when `measured` passes. Fewer operations than the baseline fail too: the improvement is recorded
 * in the baseline, so that losing it later is a regression.
 * @param {{ bytes: number, operations: object }} baseline
 * @param {{ bytes: number, operations: object }} measured
 * @returns {string[]}
 */
export function compareCounts(baseline, measured) {
  const expected = new Map(leaves(baseline.operations));
  const actual = new Map(leaves(measured.operations));
  const differences = [];
  for (const path of new Set([...expected.keys(), ...actual.keys()])) {
    const [was, is] = [expected.get(path), actual.get(path)];
    if (was === is) continue;
    const direction =
      was === undefined || is === undefined ? '' : is > was ? ' (more)' : ' (fewer)';
    differences.push(`${path}: baseline ${was ?? 'none'}, now ${is ?? 'none'}${direction}`);
  }
  const drift = (measured.bytes - baseline.bytes) / baseline.bytes;
  if (Math.abs(drift) > BYTES_TOLERANCE) {
    differences.push(
      `bytes: baseline ${baseline.bytes}, now ${measured.bytes} (${drift > 0 ? '+' : ''}${(drift * 100).toFixed(1)}%, tolerance ${BYTES_TOLERANCE * 100}%)`
    );
  }
  return differences;
}
