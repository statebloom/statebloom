#!/usr/bin/env node
// benchmarks/agents/summary.mjs — the scores, the verdict and the candidate diagnostics of an eval.
//
// Usage: node benchmarks/agents/summary.mjs [<directory or result file> …]   (pnpm eval:agents:summary)
//   default: every file of benchmarks/agents/results/
// Exit: 0 printed with a verdict; 1 the results give no verdict, with the reasons; 2 no result or a file that is none.
// A smoke result is refused before anything is printed about it.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isEntryPoint } from '../../scripts/lib/entry-point.mjs';
import { runGuard, UsageError } from '../../scripts/statebloom-guards/lib.mjs';
import { RESULTS_DIR } from './config.mjs';
import { candidateDiagnostics, judge, refusals, summarize } from './harness/summary.mjs';

function readResults(paths) {
  const files = paths.flatMap((path) =>
    existsSync(path) && statSync(path).isDirectory()
      ? readdirSync(path)
          .filter((name) => name.endsWith('.json'))
          .map((name) => join(path, name))
      : [path]
  );
  if (files.length === 0) throw new UsageError('there are no results');
  return files.map((file) => {
    const result = JSON.parse(readFileSync(file, 'utf8'));
    if (result.suite !== 'agents' || result.schema !== 1)
      throw new UsageError(`${file} is no result of this eval`);
    return result;
  });
}

function main(argv) {
  if (argv.length === 0 && !existsSync(RESULTS_DIR)) throw new UsageError('there are no results');
  const results = readResults(argv.length > 0 ? argv : [RESULTS_DIR]);
  const smoke = results.filter(({ kind }) => kind !== 'measured');
  if (smoke.length > 0) {
    throw new UsageError(
      `${smoke.length} of the files are smoke results, whose scores are the reference solutions'`
    );
  }
  const summary = summarize(results);
  for (const [arm, { byTask, overall }] of Object.entries(summary)) {
    for (const [name, scores] of Object.entries({ ...byTask, ...(overall ? { overall } : {}) })) {
      const { accessibility, passed, runs, tokens, turns } = scores;
      console.log(
        `${arm} ${name}: ${Math.round(passed * 100)}% of ${runs} passed, ${turns} turns and ${tokens} tokens until verified, ${accessibility.toFixed(1)} accessibility defects`
      );
    }
  }
  const candidates = candidateDiagnostics(results);
  console.log(`\nFailures that no SBnnn code reported (${candidates.length}):`);
  for (const { arms, check, count, models, problem, task } of candidates) {
    console.log(
      `  ${task} ${check}, ${count} times (${arms.join(', ')}; ${models.join(', ')}): ${problem}`
    );
  }
  const reasons = refusals(results);
  if (reasons.length > 0) {
    console.log(`\nNo verdict:\n${reasons.map((reason) => `  ${reason}`).join('\n')}`);
    return 1;
  }
  const { belowWeakest, measures, passes } = judge(summary);
  console.log(
    `\nStateBloom ${passes ? 'passes' : 'does not pass'} the rule: ${JSON.stringify(measures)}`
  );
  if (belowWeakest.length > 0)
    console.log(`Below the weakest stack in: ${belowWeakest.join(', ')}`);
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('eval summary', () => main(process.argv.slice(2)));
