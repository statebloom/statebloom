// benchmarks/element-cost/config.mjs — what the element-cost scenario is pinned to: its variants, its
// counts, what is measured and the size of a run. A results file holds it as `settings`.
//
// No rule judges a result yet. The owner agrees on what result leads to a change before the first
// measured run (issue #996), as `FAST_RULE` does in harness/config.mjs. That rule is added here.

/** The five ways the same list of texts is rendered (src/variants.ts). */
export const VARIANTS = ['define-view', 'html-element', 'keyed-repeat', 'lit', 'react'];

/** What each sample holds, per element or per update. Lower is better for each. */
export const METRICS = {
  /** Creating and connecting the list, until it is laid out; per element. */
  mount: 'µs',
  /** Changing the text of one element of the list, until it is laid out; per update. */
  update: 'µs',
  /** Removing every element of the list; per element. */
  remove: 'µs',
  /** Heap the mounted list keeps (JavaScript, DOM and backing stores); per element. */
  memory: 'bytes',
};

/**
 * A round measures every variant at every count once, in an order shuffled for that round. Each
 * measurement starts its own browser and reads the memory, then plays `warmups` samples without
 * keeping them and `samples` samples. A sample mounts and removes the list as often as it takes to
 * reach `elements` elements, at least once, and then updates one element after the other for
 * `updateMs`, at least once.
 */
export const MEASURED = {
  counts: [100, 1000, 10_000],
  rounds: 10,
  warmups: 2,
  samples: 3,
  elements: 10_000,
  updateMs: 20,
};
export const SMOKE = {
  counts: [100],
  rounds: 1,
  warmups: 0,
  samples: 1,
  elements: 100,
  updateMs: 0,
};
