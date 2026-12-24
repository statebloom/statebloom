#!/usr/bin/env node
// scripts/statebloom-guards/benchmark-baselines.mjs — fail when a benchmark baseline
// (benchmarks/baselines/counts.json, timing.json) is not the one its last update record describes,
// or when the results file behind the timing baseline was edited. Every update therefore shows up in
// a review as a new file with a reason (benchmarks/baselines/updates/).
//
// Usage: node scripts/statebloom-guards/benchmark-baselines.mjs [--root <dir>]
//   (pnpm run check:benchmark-baselines)
// Exit: 0 every baseline matches its records; 1 one does not; 2 the check could not run.
// Remedy: restore the file and update it with `pnpm bench:baseline <counts|timing> --reason "<why>"`.

import {
  auditBaseline,
  BASELINES,
  baselinePath,
  readTimingBaseline,
  readUpdates,
} from '../../benchmarks/baselines.mjs';
import { parseOptions, rootFrom, runGuard } from './lib.mjs';

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const problems = BASELINES.flatMap((name) => auditBaseline(root, name));
  try {
    readTimingBaseline(root);
  } catch (error) {
    problems.push(error.message);
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`benchmark-baselines: ${problem}`);
    console.error(
      'Restore the file, then update it with: pnpm bench:baseline <counts|timing> --reason "<why>"'
    );
    return 1;
  }
  for (const name of BASELINES) {
    const count = readUpdates(root, name).length;
    console.log(
      `benchmark-baselines: ${baselinePath(name)}: ${count} recorded update(s), current.`
    );
  }
  return 0;
}

await runGuard('benchmark-baselines', () => main(process.argv.slice(2)));
