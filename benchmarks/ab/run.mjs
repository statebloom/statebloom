#!/usr/bin/env node
// benchmarks/ab/run.mjs — compares the benchmark implementation at a base commit (A) with the one in the
// working tree (B), on the four metrics of `FAST_RULE`. What it measures and what not:
// benchmarks/README.md, "A/B comparison".
//
// Usage: node benchmarks/ab/run.mjs [--base <ref>] [--metrics <list>] [--operations <list>]
//          [--rounds <n>]   (pnpm bench:ab)
//        node benchmarks/ab/run.mjs --self-test [--metrics <list>] [--rounds <n>]
//   --base        the commit of A (default: where the branch left origin/main)
//   --metrics     a comma-separated list of update, memory, transferred, startup (default: all)
//   --operations  the operations of `update`, by any part of their name: select,update10th (default: all)
//   --rounds      how often both builds are loaded anew, for each metric (default: config.mjs). Four times as
//                 many make an interval half as wide
//   --self-test   compares the working tree with itself, which may show no difference, and then with a
//                 regression planted in each metric (planted.mjs), which has to show as more
// It writes nothing, gates nothing and refuses to run in CI.
// Exit: 0 measured, whatever the result; 1 the self-test failed; 2 bad usage or a failure.

import { parseArgs } from 'node:util';
import { isEntryPoint } from '../../scripts/lib/entry-point.mjs';
import { runGuard, UsageError } from '../../scripts/statebloom-guards/lib.mjs';
import { OPERATIONS } from '../harness/config.mjs';
import { compare, perLine, verdictOf } from '../harness/paired.mjs';
import { collectFacts, judge } from '../harness/preflight.mjs';
import { AB_METRICS, LINES } from './config.mjs';
import {
  bundle,
  bundleCommit,
  bundleWorkingTree,
  commitOf,
  launch,
  measureMemory,
  measureStartup,
  measureUpdate,
  mergeBase,
  serve,
  transferredBytes,
} from './driver.mjs';
import { plant, PLANTED } from './planted.mjs';

const NAME = 'bench:ab';
const say = (message = '') => console.log(message);

/** The operations that `list` names; each part has to name at least one. */
export function operationsOf(list) {
  if (list === undefined) return OPERATIONS;
  const named = list.split(',').map((part) => {
    const found = OPERATIONS.filter((id) => part !== '' && id.includes(part));
    if (found.length === 0) throw new UsageError(`no operation has "${part}" in its name`);
    return found;
  });
  return OPERATIONS.filter((id) => named.some((found) => found.includes(id)));
}

export function parseCommand(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        base: { type: 'string' },
        metrics: { type: 'string' },
        operations: { type: 'string' },
        rounds: { type: 'string' },
        'self-test': { type: 'boolean', default: false },
      },
    }));
  } catch (error) {
    throw new UsageError(error.message);
  }
  const metrics = values.metrics?.split(',') ?? AB_METRICS;
  const unknown = metrics.filter((metric) => !AB_METRICS.includes(metric));
  if (unknown.length > 0) throw new UsageError(`unknown metric: ${unknown.join(', ')}`);
  const rounds = values.rounds === undefined ? undefined : Number(values.rounds);
  if (rounds !== undefined && !(Number.isInteger(rounds) && rounds >= 2)) {
    throw new UsageError('--rounds needs a whole number from 2');
  }
  const selfTest = values['self-test'];
  if (selfTest && (values.base !== undefined || values.operations !== undefined)) {
    throw new UsageError('--self-test takes neither --base nor --operations');
  }
  if (values.operations !== undefined && !metrics.includes('update')) {
    throw new UsageError('--operations needs the metric update');
  }
  const operations = operationsOf(values.operations);
  return { base: values.base, metrics, operations, rounds, selfTest };
}

const percent = (fraction) => `${fraction >= 0 ? '+' : ''}${(fraction * 100).toFixed(2)}%`;
const UNITS = {
  ms: (value) => `${value.toFixed(3)} ms`,
  KiB: (value) => `${(value / 1024).toFixed(1)} KiB`,
};

function print(lines, unit) {
  for (const line of lines) {
    const values = line.a === undefined ? '' : `${UNITS[unit](line.a)} -> ${UNITS[unit](line.b)}`;
    const range = `[${percent(line.low)}, ${percent(line.high)}]`;
    say(
      `  ${line.name.padEnd(24)}${values.padEnd(28)}${percent(line.estimate).padStart(8)}  ${range.padEnd(20)} ${verdictOf(line)}`
    );
  }
}

/** Measures A and B, two bundles, on `metrics`, prints the result and returns its lines. */
async function measure([a, b], { metrics, operations, rounds }) {
  const seed = Date.now() >>> 0;
  const timed = metrics.filter((metric) => metric !== 'transferred');
  const count = timed.reduce(
    (sum, metric) => sum + (metric === 'update' ? operations.length + 1 : LINES[metric]),
    0
  );
  const confidence = perLine(Math.max(1, count));
  const results = [];
  const report = (title, lines, unit) => {
    say(title);
    print(lines, unit);
    results.push(...lines);
  };
  if (metrics.includes('transferred')) {
    const [before, after] = [transferredBytes(a), transferredBytes(b)];
    const estimate = after / before - 1;
    say('transferred: brotli, exact');
    say(
      `  ${'transferred'.padEnd(24)}${`${before} B -> ${after} B`.padEnd(28)}${percent(estimate).padStart(8)}`
    );
    results.push({ name: 'transferred', estimate, low: estimate, high: estimate, margin: 0 });
  }
  if (timed.length === 0) return results;
  const served = await serve([a, b]);
  const browser = await launch();
  try {
    if (metrics.includes('update')) {
      const taken = await measureUpdate(browser, served.urls, { seed, operations, rounds });
      const headline = 'update';
      report(
        'update: script, style and layout',
        compare({ rounds: taken.total, headline, confidence }),
        'ms'
      );
      say('  of which script (not counted among the results)');
      print(compare({ rounds: taken.script, headline, confidence }), 'ms');
    }
    if (metrics.includes('memory')) {
      const taken = await measureMemory(browser, served.urls, { seed, rounds });
      report('memory', compare({ rounds: taken, headline: 'memory', confidence }), 'KiB');
    }
    if (metrics.includes('startup')) {
      const taken = await measureStartup(browser, served.urls, { seed, rounds });
      report('startup: first paint', compare({ rounds: taken, confidence }), 'ms');
    }
  } finally {
    await browser.close();
    await served.close();
  }
  return results;
}

async function selfTest({ metrics, operations, rounds }) {
  const failures = [];
  const plain = await bundleWorkingTree();
  say('A/A: the working tree against itself');
  const same = await measure([plain, plain], { metrics, operations, rounds });
  for (const line of same) {
    if (line.low > 0 || line.high < 0) failures.push(`A/A shows a difference in ${line.name}`);
  }
  for (const metric of metrics) {
    const { what, shows } = PLANTED[metric];
    say(`\nplanted in ${metric}: ${what}`);
    const planted = await bundle(undefined, [plant(metric)]);
    const lines = await measure([plain, planted], { metrics: [metric], operations, rounds });
    for (const name of shows) {
      if (!(lines.find((line) => line.name === name)?.low > 0)) {
        failures.push(`the planted regression does not show in ${name}`);
      }
    }
  }
  say();
  for (const failure of failures) console.error(`${NAME}: FAIL ${failure}`);
  if (failures.length === 0)
    say(`${NAME}: the A/A shows nothing and every planted regression shows`);
  return failures.length === 0 ? 0 : 1;
}

async function main(argv) {
  const command = parseCommand(argv);
  const facts = collectFacts();
  if (facts.ci) throw new UsageError('CI is set in the environment; timing never runs in CI');
  // The pairs cancel most of what disturbs a run, so this one is not refused, as a measured run is.
  const notes = facts.platform === 'darwin' ? judge({ ...facts, uncommitted: false }) : [];
  for (const note of notes) say(`note, the interval may be wider: ${note}`);
  if (command.selfTest) return selfTest(command);
  const base = commitOf(command.base ?? mergeBase());
  say(`A: ${base.slice(0, 7)}, B: the working tree. More is slower or larger.`);
  await measure([await bundleCommit(base), await bundleWorkingTree()], command);
  return 0;
}

if (isEntryPoint(import.meta.url)) await runGuard(NAME, () => main(process.argv.slice(2)));
