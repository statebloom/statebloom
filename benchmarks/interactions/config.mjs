// benchmarks/interactions/config.mjs — what the five interaction scenarios are pinned to: their data,
// their CPU rate, what is measured in each, and the size of a run. The page (src/) and the driver read
// it, so it uses nothing of Node or of a browser. A results file holds all of it as `settings`, and two
// runs with different settings are not compared.

/** How many times slower than the machine the page's main thread runs. A worker is not slowed. */
const CPU_RATE = 4;

/**
 * The scenarios. `measure` is the time each sample takes: `paint`, from the input event to the first
 * painted frame that shows the end state, or `frame`, the 95th percentile of the time between two
 * frames until then. `freshProfile` starts every sample, and every warm-up, in a new browser whose
 * profile is empty.
 */
export const SCENARIOS = {
  'filter-grid': { cpuRate: CPU_RATE, measure: 'paint', freshProfile: false },
  'open-dialog': { cpuRate: CPU_RATE, measure: 'paint', freshProfile: false },
  'scroll-rows': { cpuRate: CPU_RATE, measure: 'frame', freshProfile: false },
  'write-during-sync': { cpuRate: CPU_RATE, measure: 'paint', freshProfile: false },
  'cold-store': { cpuRate: CPU_RATE, measure: 'paint', freshProfile: true },
};

export const DATA = {
  /** The rows of the grid that is filtered in memory. */
  filterRows: 10_000,
  scrollRows: 100_000,
  scrollColumns: 20,
  rowHeight: 32,
  wheelEvents: 30,
  /** Pixels per wheel event: 20 rows. */
  wheelDelta: 640,
  /** The notes the store has before the sync, and those the sync brings. */
  storedNotes: 1000,
  syncedNotes: 20_000,
  /** The notes a new store gets. */
  firstNotes: 100,
  /** The notes the page asks the store for. */
  shownNotes: 50,
};

export const VIEWPORT = { width: 1280, height: 800 };

/**
 * A round measures every scenario once, in an order shuffled for that round. Each measurement starts
 * its own browser, plays the scenario `warmups` times without keeping the result, and then `samples`
 * times.
 */
export const MEASURED = { rounds: 10, warmups: 2, samples: 3 };
export const SMOKE = { rounds: 1, warmups: 1, samples: 1 };

/** What a results file says of how it was taken. */
export const settingsOf = (size) => ({
  ...size,
  data: DATA,
  scenarios: SCENARIOS,
  viewport: VIEWPORT,
});

const ids = Object.entries(SCENARIOS);
/** Every value of a results file, by the id its samples have. Lower is better for each. */
export const INTERACTION_UNITS = Object.fromEntries(
  ids.flatMap(([id, { measure }]) => [
    [`${id}.${measure}`, 'ms'],
    [`${id}.long-tasks`, 'ms'],
    [`${id}.memory`, 'MiB'],
  ])
);
/**
 * What is compared with the baseline. The long tasks are recorded only: the median of a scenario
 * without any is 0, and no change can be expressed as a share of that.
 */
export const INTERACTIONS_GATED = Object.keys(INTERACTION_UNITS).filter(
  (id) => !id.endsWith('.long-tasks')
);
