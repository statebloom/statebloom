#!/usr/bin/env node
// benchmarks/gate/timing.mjs — compare a measured run with the timing baseline. A release step on
// the measuring machine, after `pnpm bench`; CI never runs it, because a shared runner's timings say
// nothing about the code.
//
// Usage: node benchmarks/gate/timing.mjs <results file>   (pnpm bench:gate <results file>)
// Exit: 0 nothing is slower or larger than the baseline by more than its tolerance; 1 something is;
//       2 no verdict: no baseline yet, CI, a noisy, short or smoke run, or runs that are not
//       comparable (other hardware, Chrome, js-framework-benchmark or settings).
// Remedy: find the regression; or, when the change is intended, adopt the run with
// `pnpm bench:baseline timing --from <results file> --reason "<why>"`.
//
// The tolerance of each benchmark is computed from the baseline's own rounds (timing-compare.mjs).

import { readFileSync } from 'node:fs';
import { isEntryPoint } from '../../scripts/lib/entry-point.mjs';
import { runGuard, UsageError } from '../../scripts/statebloom-guards/lib.mjs';
import { readTimingBaseline } from '../baselines.mjs';
import { REPO_ROOT, UNITS } from '../harness/config.mjs';
import { compareTiming, incomparable, unusable } from './timing-compare.mjs';

function main(argv) {
  if (process.env.CI) throw new UsageError('timing is not judged in CI.');
  if (argv.length !== 1)
    throw new UsageError('usage: node benchmarks/gate/timing.mjs <results file>');
  const candidate = JSON.parse(readFileSync(argv[0], 'utf8'));
  const baseline = readTimingBaseline(REPO_ROOT);
  if (baseline === null) {
    throw new UsageError(
      'there is no timing baseline yet; adopt a run with `pnpm bench:baseline timing`.'
    );
  }
  for (const [what, problems] of [
    [`${argv[0]} cannot be judged`, unusable(candidate)],
    [`the baseline ${baseline.path} cannot be used`, unusable(baseline.results)],
    ['the two runs cannot be compared', incomparable(baseline.results, candidate)],
  ]) {
    if (problems.length > 0) throw new UsageError(`${what}:\n  ${problems.join('\n  ')}`);
  }
  if (baseline.results.environment.os !== candidate.environment.os) {
    console.log(
      `benchmark-timing: note: the baseline ran on ${baseline.results.environment.os}, this run on ${candidate.environment.os}`
    );
  }
  const percent = (value) => `${(value * 100).toFixed(1)}%`;
  const compared = compareTiming(baseline.results, candidate);
  for (const { id, baseline: was, current, change, tolerance, ok } of compared) {
    console.log(
      `benchmark-timing: ${ok ? 'ok  ' : 'FAIL'} ${id}: ${was.toFixed(2)} -> ${current.toFixed(2)} ${UNITS[id]}, ${change > 0 ? '+' : ''}${percent(change)} (tolerance ${percent(tolerance)})`
    );
  }
  return compared.every(({ ok }) => ok) ? 0 : 1;
}

if (isEntryPoint(import.meta.url))
  await runGuard('benchmark-timing', () => main(process.argv.slice(2)));
