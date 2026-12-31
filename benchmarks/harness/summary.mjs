// benchmarks/harness/summary.mjs — the statistics of a results file and the verdicts drawn from them.
// Pure functions: the runners, the timing gate and the published-numbers guard all read results
// through this module, so there is one definition of every number.
//
// A results file holds `samples`: `{ round, library, benchmark, values }`, where `benchmark` is an
// id of `UNITS` (config.mjs) or, in a run of the interactions, of `INTERACTION_UNITS`
// (../interactions/config.mjs). Lower is better for every one of them.

import { MEASURED, METRICS, PASS_RULE } from '../element-cost/config.mjs';
import { INTERACTION_UNITS } from '../interactions/config.mjs';
import {
  COMPARISON,
  FAST_RULE,
  LIBRARIES,
  MEMORY,
  OPERATIONS,
  STARTUP,
  SUBJECT,
  TRANSFERRED,
  UNITS,
} from './config.mjs';

/** The `q` quantile of `values`, interpolated linearly between the two nearest. */
export function quantile(values, q) {
  if (values.length === 0) throw new Error('no values to take a quantile of');
  const sorted = values.toSorted((a, b) => a - b);
  const position = (sorted.length - 1) * q;
  const below = Math.floor(position);
  const above = Math.min(below + 1, sorted.length - 1);
  return sorted[below] + (sorted[above] - sorted[below]) * (position - below);
}

export const median = (values) => quantile(values, 0.5);

export function geometricMean(values) {
  if (values.length === 0 || values.some((value) => !(value > 0))) {
    throw new Error('a geometric mean needs at least one value, all above 0');
  }
  return Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);
}

/** The sample standard deviation divided by the mean; `undefined` for fewer than two values. */
export function relativeDeviation(values) {
  if (values.length < 2) return undefined;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance) / mean;
}

/**
 * Every sample of one library in one benchmark: the median, its spread, and `noise`, the relative
 * deviation of the per-round medians. Each round starts new browsers in a new order, so that is how
 * far a repeat of the measurement moves. `undefined` when the pair was not measured.
 */
export function statistics(results, library, benchmark) {
  const rounds = new Map();
  for (const sample of results.samples) {
    if (sample.library !== library || sample.benchmark !== benchmark) continue;
    rounds.set(sample.round, [...(rounds.get(sample.round) ?? []), ...sample.values]);
  }
  const values = [...rounds.values()].flat();
  if (values.length === 0) return undefined;
  const [q1, q3] = [quantile(values, 0.25), quantile(values, 0.75)];
  return {
    n: values.length,
    rounds: rounds.size,
    median: median(values),
    q1,
    q3,
    iqr: q3 - q1,
    min: Math.min(...values),
    max: Math.max(...values),
    noise: relativeDeviation([...rounds.values()].map(median)),
  };
}

/** One library's four headline metrics, from the medians of its benchmarks. */
function headline(benchmarks) {
  const medians = (ids) => ids.map((id) => benchmarks[id].median);
  return {
    update: geometricMean(medians(OPERATIONS)),
    startup: benchmarks[STARTUP].median,
    memory: geometricMean(medians(MEMORY)),
    transferred: benchmarks[TRANSFERRED].median,
  };
}

/**
 * Applies `FAST_RULE`. `libraries` maps every library to `{ metrics, benchmarks }`.
 * `metrics.<name>.fast` and `operations.fast` are the parts; `fast` is all of them together, and
 * `operations.failing` names each operation past the ratio.
 */
export function verdict(libraries) {
  const compare = (read) => {
    const statebloom = read(libraries[SUBJECT]);
    const medianOfOthers = median(COMPARISON.map((library) => read(libraries[library])));
    return { statebloom, medianOfOthers, ratio: statebloom / medianOfOthers };
  };
  const metrics = Object.fromEntries(
    FAST_RULE.metrics.map((name) => {
      const compared = compare((library) => library.metrics[name]);
      return [name, { ...compared, fast: compared.statebloom <= compared.medianOfOthers }];
    })
  );
  const byOperation = Object.fromEntries(
    OPERATIONS.map((id) => {
      const compared = compare((library) => library.benchmarks[id].median);
      const limit = FAST_RULE.maxOperationRatio * compared.medianOfOthers;
      return [id, { ...compared, fast: compared.statebloom <= limit }];
    })
  );
  const failing = OPERATIONS.filter((id) => !byOperation[id].fast);
  return {
    fast: failing.length === 0 && Object.values(metrics).every((metric) => metric.fast),
    metrics,
    operations: { fast: failing.length === 0, failing, byOperation },
  };
}

/**
 * The summary of a results file: per-library statistics and headline metrics, and the verdict. The
 * verdict is `null` when the file lacks a library or a benchmark, so a partial run claims nothing.
 */
export function summarize(results) {
  const libraries = {};
  for (const library of Object.keys(LIBRARIES)) {
    const benchmarks = {};
    for (const benchmark of Object.keys(UNITS)) {
      const stats = statistics(results, library, benchmark);
      if (stats !== undefined) benchmarks[benchmark] = { unit: UNITS[benchmark], ...stats };
    }
    if (Object.keys(benchmarks).length === 0) continue;
    const complete = Object.keys(UNITS).every((id) => id in benchmarks);
    libraries[library] = {
      version: results.libraries[library].version,
      metrics: complete ? headline(benchmarks) : null,
      benchmarks,
    };
  }
  const complete = Object.keys(LIBRARIES).every((library) => libraries[library]?.metrics);
  return {
    kind: results.kind,
    measured: results.finishedAt.slice(0, 10),
    statebloom: { version: results.libraries[SUBJECT]?.version, commit: results.git.sha },
    chrome: results.environment.chrome,
    hardware: results.environment.hardware,
    rule: FAST_RULE,
    verdict: complete ? verdict(libraries) : null,
    libraries,
  };
}

/**
 * The statistics of a run of the interactions: per measured value its unit, the CPU rate it was taken
 * at, the median and the spread.
 */
export function interactionStatistics(results) {
  return Object.fromEntries(
    Object.entries(INTERACTION_UNITS).map(([id, unit]) => {
      const [scenario] = id.split('.');
      const { cpuRate } = results.settings.scenarios[scenario];
      return [id, { unit, cpuRate, ...statistics(results, SUBJECT, id) }];
    })
  );
}

/**
 * Applies `PASS_RULE` to the statistics of a run of the element-cost scenario, which hold per variant
 * and `<metric>.<count>` a `median`. `comparisons` has every metric at every count; `pass` is that of
 * the judged ones. Throws when a figure the rule needs is missing, so that no verdict rests on less.
 */
export function elementCostVerdict(summary) {
  const { subject, reference, maxRatio, counts, metrics } = PASS_RULE;
  const comparisons = [];
  for (const metric of Object.keys(METRICS)) {
    for (const count of new Set([...MEASURED.counts, ...counts])) {
      const id = `${metric}.${count}`;
      const value = summary[subject]?.[id]?.median;
      const against = summary[reference]?.[id]?.median;
      const judged = metrics.includes(metric) && counts.includes(count);
      if (!Number.isFinite(value) || !Number.isFinite(against)) {
        if (!judged) continue;
        throw new Error(`no verdict: ${id} of ${subject} or ${reference} is missing`);
      }
      comparisons.push({
        metric,
        count,
        ratio: value / against,
        judged,
        pass: judged ? value <= maxRatio * against : null,
      });
    }
  }
  return { pass: comparisons.every((entry) => entry.pass !== false), comparisons };
}

/** The verdict of the element-cost scenario as lines for a terminal. */
export function describeElementCostVerdict({ pass, comparisons }) {
  const { subject, reference, maxRatio } = PASS_RULE;
  return [
    `pass: ${pass} (${subject} at most ${maxRatio}x ${reference})`,
    ...comparisons.map(({ metric, count, ratio, judged, pass: held }) => {
      const mark = judged ? (held ? 'ok  ' : 'FAIL') : 'info';
      return `${mark} ${metric}.${count}: ${ratio.toFixed(2)}x${judged ? '' : ', not judged'}`;
    }),
  ];
}

/** The verdict as lines for a terminal. */
export function describeVerdict({ verdict: result }) {
  if (result === null) return ['no verdict: the run did not measure every library and benchmark'];
  const line = (name, { ratio, fast }) =>
    `${fast ? 'ok  ' : 'SLOW'} ${name}: ${ratio.toFixed(2)}x the median of ${COMPARISON.join(', ')}`;
  return [
    `fast: ${result.fast}`,
    ...Object.entries(result.metrics).map(([name, metric]) => line(name, metric)),
    ...Object.entries(result.operations.byOperation).map(([id, entry]) => line(id, entry)),
  ];
}
