// benchmarks/ab/config.mjs — what the A/B comparison measures, and how often.

import { PASS_RULE } from '../element-cost/config.mjs';
import { MEMORY, OPERATIONS } from '../harness/config.mjs';

/** The metrics of `FAST_RULE`. */
export const AB_METRICS = ['update', 'memory', 'transferred', 'startup'];
/** The metrics of `--element-cost`: those its pass rule judges. */
export const ELEMENT_METRICS = PASS_RULE.metrics;

/**
 * A round loads both variants anew. `pairs` is how many pairs of samples it takes of each operation, and
 * `repeats` how often a sample plays it: a click of a fraction of a millisecond is too short for the
 * clock. An operation that needs other rows for each click plays once.
 */
export const UPDATE = {
  rounds: 12,
  warmups: 3,
  operations: {
    '01_run1k': { pairs: 5, repeats: 1 },
    '02_replace1k': { pairs: 5, repeats: 1 },
    '03_update10th1k_x16': { pairs: 9, repeats: 5 },
    '04_select1k': { pairs: 9, repeats: 10 },
    '05_swap1k': { pairs: 9, repeats: 5 },
    '06_remove-one-1k': { pairs: 9, repeats: 5 },
    '07_create10k': { pairs: 2, repeats: 1 },
    '08_create1k-after1k_x2': { pairs: 5, repeats: 1 },
    '09_clear1k_x8': { pairs: 7, repeats: 1 },
  },
};
/** One pair of page loads in each round; a page is measured in the three states in turn. */
export const MEMORY_ROUNDS = 16;
export const STARTUP_ROUNDS = { rounds: 12, pairs: 9 };

/**
 * `--element-cost` plays the variant `PASS_RULE` judges at the counts it judges. A round loads both pages
 * anew and takes `pairs` pairs of samples of each count, after `warmups`. A sample mounts and removes the
 * list as often as it takes to reach `elements` elements, as in the measured run.
 */
export const ELEMENT_COST = {
  variant: PASS_RULE.subject,
  counts: PASS_RULE.counts,
  rounds: 16,
  warmups: 3,
  pairs: 7,
  elements: 10_000,
};
/** One pair of page loads per count in each round. */
export const ELEMENT_MEMORY_ROUNDS = 12;

/** How many results each metric reports. */
export const LINES = { update: OPERATIONS.length + 1, memory: MEMORY.length + 1, startup: 1 };
