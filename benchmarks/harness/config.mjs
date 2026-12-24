// benchmarks/harness/config.mjs — everything a benchmark run is pinned to, and the rule that turns
// its results into a verdict. The rule was fixed on 2026-12-23, before any result existed; change
// it only in a change that says why, never beside a new results file.

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BENCHMARKS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = resolve(BENCHMARKS_DIR, '..');
/** Everything downloaded or built for a run, and unfinished runs. Ignored by git. */
export const WORK_DIR = resolve(BENCHMARKS_DIR, '.work');
/** Finished measured runs: `<time>-<sha>.json` (raw) and `<time>-<sha>.summary.json`. Committed. */
export const RESULTS_DIR = resolve(BENCHMARKS_DIR, 'results');

/** js-framework-benchmark, fetched at this commit and never copied into the repository. */
export const UPSTREAM = {
  url: 'https://github.com/krausest/js-framework-benchmark',
  tag: 'chrome158',
  commit: 'e18468299ade0fee7724ca2bc807faf7a191084e',
};

/** The Chrome for Testing build every library is measured in: the major version upstream's tag used. */
export const CHROME_VERSION = '158.0.8127.107';

/**
 * The libraries, by the name results use, and the directory of the upstream keyed implementation.
 * Upstream has several for some of them; the one taken is the library's own default style without an
 * add-on package: function components with hooks for React and Preact (`preact/hooks` ships inside
 * `preact`, which npm served about twelve times as often in December 2026 as the separate `@preact/signals`), and
 * single-file components for Vue. Each implementation's version is the one its committed
 * `package-lock.json` pins at the commit above.
 */
export const LIBRARIES = {
  statebloom: 'statebloom',
  lit: 'lit',
  solid: 'solid',
  preact: 'preact-hooks',
  vue: 'vue',
  react: 'react-hooks',
};
export const SUBJECT = 'statebloom';
export const COMPARISON = ['lit', 'solid', 'preact', 'vue', 'react'];

/** The nine CPU operations. The runner fails when upstream's list differs from this one. */
export const OPERATIONS = [
  '01_run1k',
  '02_replace1k',
  '03_update10th1k_x16',
  '04_select1k',
  '05_swap1k',
  '06_remove-one-1k',
  '07_create10k',
  '08_create1k-after1k_x2',
  '09_clear1k_x8',
];
export const MEMORY = ['21_ready-memory', '22_run-memory', '25_run-clear-memory'];
/** Upstream's size benchmark loads the page once and yields the two measurements below. */
export const PAGE_LOAD = '40_sizes';
export const STARTUP = '43_first-paint';
export const TRANSFERRED = '42_size-compressed';

export const UNITS = {
  ...Object.fromEntries(OPERATIONS.map((id) => [id, 'ms'])),
  ...Object.fromEntries(MEMORY.map((id) => [id, 'MiB'])),
  [STARTUP]: 'ms',
  [TRANSFERRED]: 'bytes',
};

/**
 * The size of a run. A round measures every library in every benchmark once, in an order shuffled
 * for that round. Each CPU unit starts one browser and takes `cpuIterations` samples in it (plus the
 * share upstream adds to an operation it finds noisy); each page-load unit starts a fresh browser.
 */
export const MEASURED = { rounds: 10, cpuIterations: 3, pageLoads: 3 };
export const SMOKE = { rounds: 1, cpuIterations: 1, pageLoads: 1 };

/** The verdict: at or better than the median library on each metric, no operation past the ratio. */
export const FAST_RULE = {
  metrics: ['update', 'startup', 'memory', 'transferred'],
  maxOperationRatio: 1.5,
};
