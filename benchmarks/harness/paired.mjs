// benchmarks/harness/paired.mjs — the statistics of the A/B comparison (../ab/run.mjs). Pure functions.
//
// The samples of one page load share its compiled code and its memory, so they are not independent: a
// page can be a little faster than the next one with the same code for as long as it lives. The unit that
// counts is therefore the round, which loads both variants anew. Each round gives one number, and the
// interval comes from how the rounds differ.

import { median } from './summary.mjs';

/** The density of Student's t at `x`, not normalized. */
const density = (x, df) => (1 + (x * x) / df) ** (-(df + 1) / 2);

/** Simpson's rule on `f` from 0 to `end`. */
function integrate(f, end) {
  const steps = 2000;
  const h = end / steps;
  let sum = f(0) + f(end);
  for (let i = 1; i < steps; i += 1) sum += f(i * h) * (i % 2 === 1 ? 4 : 2);
  return (sum * h) / 3;
}

/** The `t` with `confidence` of Student's distribution between `-t` and `t`. */
export function tCritical(df, confidence) {
  if (!(df >= 1)) throw new Error('an interval needs at least two rounds');
  // With `x = sqrt(df) * tan(angle)` the whole distribution is a finite range.
  const inAngle = (angle) => density(Math.sqrt(df) * Math.tan(angle), df) / Math.cos(angle) ** 2;
  const half = integrate(inAngle, Math.PI / 2 - 1e-9);
  let [low, high] = [0, Math.PI / 2 - 1e-9];
  for (let i = 0; i < 50; i += 1) {
    const middle = (low + high) / 2;
    if (integrate(inAngle, middle) < confidence * half) low = middle;
    else high = middle;
  }
  return Math.sqrt(df) * Math.tan(low);
}

/** The mean of `values`, one from each round, and the interval that holds the true one. */
export function interval(values, confidence) {
  const estimate = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - estimate) ** 2, 0) / (values.length - 1);
  const margin = tCritical(values.length - 1, confidence) * Math.sqrt(variance / values.length);
  return { estimate, low: estimate - margin, high: estimate + margin, margin };
}

/** One round's `[a, b]` pairs as one number: the median difference, as a fraction of the median `a`. */
export const roundDifference = (pairs) =>
  median(pairs.map(([a, b]) => b - a)) / median(pairs.map(([a]) => a));

/** The geometric mean of several relative differences, as a relative difference. */
const combine = (differences) =>
  Math.exp(differences.reduce((sum, d) => sum + Math.log(1 + d), 0) / differences.length) - 1;

/**
 * Compares B with A. `rounds` holds per round, by measurement, its pairs; every round has the same
 * measurements. `headline` adds a line of that name for their geometric mean, as `FAST_RULE` combines
 * them. `confidence` is that of one line.
 * @param {{ rounds: Record<string, [number, number][]>[], headline?: string, confidence: number }} samples
 */
export function compare({ rounds, headline, confidence }) {
  const names = Object.keys(rounds[0] ?? {}).toSorted();
  const lines = names.map((name) => {
    const all = rounds.flatMap((round) => round[name]);
    return {
      name,
      a: median(all.map(([a]) => a)),
      b: median(all.map(([, b]) => b)),
      ...interval(
        rounds.map((round) => roundDifference(round[name])),
        confidence
      ),
    };
  });
  if (headline === undefined) return lines;
  const combined = rounds.map((round) =>
    combine(names.map((name) => roundDifference(round[name])))
  );
  return [{ name: headline, ...interval(combined, confidence) }, ...lines];
}

/**
 * The confidence each of `lines` intervals needs, so that with `confidence` none of them misses
 * (Bonferroni). At 95% each, a comparison of a build with itself would show a difference in about every
 * second run of fifteen lines.
 */
export const perLine = (lines, confidence = 0.95) => 1 - (1 - confidence) / lines;

/** What an interval shows of B. More of any metric is worse. */
export function verdictOf({ low, high }) {
  if (low > 0) return 'more';
  return high < 0 ? 'less' : 'no difference shown';
}
