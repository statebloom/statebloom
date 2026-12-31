// scripts/lib/pool.mjs: runs the independent parts of a browser check side by side.

/**
 * Calls `run(worker, item)` for every item, each worker taking the next item as it finishes one, and
 * returns the results in the order of `items`. Rejects with the first error.
 *
 * @template W, T, R
 * @param {readonly W[]} workers
 * @param {readonly T[]} items
 * @param {(worker: W, item: T) => Promise<R>} run
 * @returns {Promise<R[]>}
 */
export async function runPool(workers, items, run) {
  /** @type {R[]} */
  const results = [];
  let next = 0;
  await Promise.all(
    workers.map(async (worker) => {
      while (next < items.length) {
        const index = next;
        next += 1;
        results[index] = await run(worker, items[index]);
      }
    })
  );
  return results;
}
