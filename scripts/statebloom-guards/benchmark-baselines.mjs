#!/usr/bin/env node
// scripts/statebloom-guards/benchmark-baselines.mjs — fail when a benchmark baseline
// (benchmarks/baselines/counts.json, timing.json, interactions.json) is not the one its last update record describes,
// when the results file behind one of the last two was edited, or when an update record that the base
// commit has was edited or removed. Every update therefore shows up in a review as a new file with a
// reason (benchmarks/baselines/updates/).
//
// Usage: node scripts/statebloom-guards/benchmark-baselines.mjs [--root <dir>] [--base <commit>]
//   (pnpm run check:benchmark-baselines)
//   --base  the commit whose records may not change. CI passes the base of the pull request. Default:
//           origin/main, else main, as this clone last saw it; nothing is fetched. The working tree is
//           compared with the point where HEAD left that commit, so a record this branch added may
//           still change. Without a Git repository or such a branch, the output says that the
//           comparison was left out.
// Exit: 0 every baseline matches its records; 1 one does not; 2 the check could not run.
// Remedy: restore the file and update it with `pnpm bench:baseline <counts|timing|interactions> --reason "<why>"`.

import { spawnSync } from 'node:child_process';
import {
  auditBaseline,
  BASELINES,
  baselinePath,
  readResultsBaseline,
  readUpdates,
  RESULTS_BASELINES,
  UPDATES_DIR,
} from '../../benchmarks/baselines.mjs';
import { parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

/** The output of a Git command in `root`, or `null` when it failed. */
function git(root, ...args) {
  const { status, stdout } = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return status === 0 ? stdout.trim() : null;
}

/** The commit HEAD and the base have in common, or `null` when there is no base to compare with. */
function comparedCommit(root, base) {
  if (base !== undefined) {
    const commit = git(root, 'merge-base', base, 'HEAD');
    if (commit === null) throw new UsageError(`--base ${base} is no commit HEAD descends from`);
    return commit;
  }
  return git(root, 'merge-base', 'origin/main', 'HEAD') ?? git(root, 'merge-base', 'main', 'HEAD');
}

/** The update records of `commit` that the working tree edits, renames or no longer has. */
function rewrittenRecords(root, commit) {
  const args = ['--name-status', '--no-renames', '--diff-filter=a', '--relative', commit];
  const changed = git(root, 'diff', ...args, '--', UPDATES_DIR);
  if (changed === null) throw new Error(`git could not compare ${UPDATES_DIR} with ${commit}`);
  return changed
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [status, file] = line.split('\t');
      return `${file} was ${status === 'D' ? 'removed' : 'edited'}; a record is never changed, add a new one`;
    });
}

function main(argv) {
  const options = parseOptions(argv, ['base', 'root']);
  const root = rootFrom(options);
  const compared = comparedCommit(root, options.base);
  const problems = BASELINES.flatMap((name) => auditBaseline(root, name));
  if (compared !== null) problems.push(...rewrittenRecords(root, compared));
  for (const name of /** @type {('interactions' | 'timing')[]} */ (RESULTS_BASELINES)) {
    try {
      readResultsBaseline(root, name);
    } catch (error) {
      problems.push(error.message);
    }
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`benchmark-baselines: ${problem}`);
    console.error(
      'Restore the file, then update it with: pnpm bench:baseline <counts|timing|interactions> --reason "<why>"'
    );
    return 1;
  }
  for (const name of BASELINES) {
    const count = readUpdates(root, name).length;
    console.log(
      `benchmark-baselines: ${baselinePath(name)}: ${count} recorded update(s), current.`
    );
  }
  console.log(
    compared === null
      ? 'benchmark-baselines: no base commit found, so the records were not compared with an earlier state.'
      : `benchmark-baselines: every record of ${compared.slice(0, 9)} is unchanged.`
  );
  return 0;
}

await runGuard('benchmark-baselines', () => main(process.argv.slice(2)));
