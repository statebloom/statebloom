// benchmarks/gate/timing-compare.mjs — how the timing gate judges a results file against the
// baseline of its suite. Pure functions over two results files (harness/summary.mjs).

import { MEMORY, OPERATIONS, STARTUP, SUBJECT, UNITS } from '../harness/config.mjs';
import { statistics } from '../harness/summary.mjs';
import { INTERACTION_UNITS, INTERACTIONS_GATED } from '../interactions/config.mjs';

/**
 * The two kinds of measured run, by the `suite` of a results file, which is also the name of the
 * baseline: what the gate compares, and the units. `timing` leaves out the transferred size, which the
 * count gate holds on every pull request.
 */
export const SUITES = {
  timing: { gated: [...OPERATIONS, ...MEMORY, STARTUP], units: UNITS },
  interactions: { gated: INTERACTIONS_GATED, units: INTERACTION_UNITS },
};
export const MIN_ROUNDS = 5;
/** Tolerance: this many times the baseline's round-to-round deviation. */
export const DEVIATIONS = 3;
/** The least tolerance, for a benchmark whose rounds happened to agree almost exactly. */
export const MIN_TOLERANCE = 0.02;
/** A round-to-round deviation above this makes a results file unusable, as baseline or candidate. */
export const MAX_NOISE = 0.1;

/**
 * Why a results file cannot be judged: it is no measured run, it is too short, or it is noisy.
 * @returns {string[]}
 */
export function unusable(results) {
  if (results.kind !== 'measured') return [`it is a ${results.kind} run`];
  const problems = [];
  if (results.preflight.length < results.settings.rounds) {
    problems.push('its rounds were not all started on a machine that passed the preflight');
  }
  for (const id of SUITES[results.suite].gated) {
    const stats = statistics(results, SUBJECT, id);
    if (stats === undefined || stats.rounds < MIN_ROUNDS) {
      problems.push(`${id}: ${stats?.rounds ?? 0} rounds; at least ${MIN_ROUNDS} are needed`);
    } else if ((stats.noise ?? 0) > MAX_NOISE) {
      problems.push(
        `${id}: rounds differ by ${((stats.noise ?? 0) * 100).toFixed(1)}%; above ${MAX_NOISE * 100}% the machine was not quiet`
      );
    }
  }
  return problems;
}

/** What differs between the two runs that makes their times incomparable. */
export function incomparable(baseline, candidate) {
  const facts = ({ environment, suite, upstream, settings }) => ({
    suite,
    hardware: environment.hardware,
    chrome: environment.chrome,
    headless: environment.headless,
    upstream: upstream?.commit,
    settings: JSON.stringify(settings),
  });
  const [was, is] = [facts(baseline), facts(candidate)];
  return Object.keys(was)
    .filter((key) => was[key] !== is[key])
    .map((key) => `${key}: baseline ${was[key]}, now ${is[key]}`);
}

/**
 * Compares StateBloom's medians. A round starts new browsers in a new order, so the deviation of the
 * baseline's round medians is what one repeat moves by; the median over all rounds moves less, which
 * leaves room for the difference between two days.
 * @returns {{ id: string, baseline: number, current: number, change: number, tolerance: number, ok: boolean }[]}
 */
export function compareTiming(baseline, candidate) {
  return SUITES[baseline.suite].gated.map((id) => {
    const was = /** @type {any} */ (statistics(baseline, SUBJECT, id));
    const is = /** @type {any} */ (statistics(candidate, SUBJECT, id));
    const tolerance = Math.max(DEVIATIONS * was.noise, MIN_TOLERANCE);
    const change = is.median / was.median - 1;
    return {
      id,
      baseline: was.median,
      current: is.median,
      change,
      tolerance,
      ok: change <= tolerance,
    };
  });
}
