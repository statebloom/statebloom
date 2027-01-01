#!/usr/bin/env node
// benchmarks/element-cost/run.mjs — what a list costs per element, rendered as one element per item or
// by a template function, in Playwright's Chromium. What is measured and what not:
// benchmarks/README.md, "Element cost".
//
// Usage: node benchmarks/element-cost/run.mjs (--smoke | --measure [--headless] [--restart])
//   (pnpm bench:element-cost)
//   --measure   the measured run. Refuses to start in CI and on a machine that is not quiet
//               (harness/preflight.mjs), before anything is built and before a browser starts, and
//               checks again before every round. Interrupted or refused, the same command continues
//               where it stopped. Writes benchmarks/results/element-cost-<time>-<sha>.json with the
//               verdict of the pass rule (config.mjs), and prints it. A failed rule exits 0 too.
//   --smoke     every variant once with a small list, headless and without the preflight. Prints for
//               each whether its end states held, and neither prints nor writes a number. Then plays
//               them again with a mistake in each (planted.mjs), and requires every one to fail for it.
//   --headless  run the measured browser headless (the default shows its window)
//   --restart   discard an unfinished measured run instead of continuing it
// Exit: 0 done, or every end state held; 1 the machine is not ready, or an end state did not hold;
//       2 bad usage or a failure, or a planted mistake that was not noticed.

import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { isEntryPoint } from '../../scripts/lib/entry-point.mjs';
import { runGuard, UsageError } from '../../scripts/statebloom-guards/lib.mjs';
import { BENCHMARKS_DIR, REPO_ROOT, RESULTS_DIR, WORK_DIR } from '../harness/config.mjs';
import { accessibilityActive } from '../harness/accessibility.mjs';
import { admit, measureUnits, refuse, resultsName } from '../harness/measured-run.mjs';
import { describeEnvironment, gitSha } from '../harness/preflight.mjs';
import { openRun, writeJson } from '../harness/run-store.mjs';
import { shuffledRounds } from '../harness/schedule.mjs';
import { describeElementCostVerdict, elementCostVerdict, statistics } from '../harness/summary.mjs';
import { EndStateError } from '../interactions/driver.mjs';
import { MEASURED, METRICS, PASS_RULE, SMOKE, VARIANTS } from './config.mjs';
import { measureVariant, servePage } from './driver.mjs';
import { PLANTED, plantMistakes } from './planted.mjs';

const NAME = 'bench:element-cost';
const say = (message) => console.log(`${NAME}: ${message}`);

function parseCommand(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        smoke: { type: 'boolean', default: false },
        measure: { type: 'boolean', default: false },
        headless: { type: 'boolean', default: false },
        restart: { type: 'boolean', default: false },
      },
    }));
  } catch (error) {
    throw new UsageError(error.message);
  }
  if (values.smoke === values.measure) throw new UsageError('pass either --smoke or --measure');
  return values;
}

function buildPackages() {
  const built = spawnSync('pnpm', ['--filter', '@statebloom/view...', 'run', 'build'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  if (built.status !== 0) throw new Error('building the packages failed');
}

/** The version of each variant that comes from a library of the registry or the workspace. */
function libraryVersions() {
  const read = (file) => JSON.parse(readFileSync(join(REPO_ROOT, file), 'utf8'));
  const { dependencies } = read(relative(REPO_ROOT, join(BENCHMARKS_DIR, 'package.json')));
  const view = { version: read('packages/view/package.json').version };
  return {
    'define-view': view,
    'keyed-repeat': view,
    lit: { version: dependencies.lit },
    react: { version: dependencies.react },
  };
}

/** Plays every variant once on the page `served`. Returns the end states that did not hold, by variant. */
async function playEach(served) {
  const failed = new Map();
  try {
    for (const variant of VARIANTS) {
      for (const count of SMOKE.counts) {
        try {
          await measureVariant(variant, count, { url: served.url, headless: true, size: SMOKE });
        } catch (error) {
          if (!(error instanceof EndStateError)) throw new Error(variant, { cause: error });
          failed.set(variant, error);
        }
      }
    }
  } finally {
    await served.close();
  }
  return failed;
}

async function smoke() {
  buildPackages();
  const failed = await playEach(await servePage());
  for (const variant of VARIANTS) {
    const error = failed.get(variant);
    if (error) console.error(`${NAME}: FAIL ${variant}: ${error.message}`);
    else say(`ok   ${variant}: the end state held after mount, update and removal`);
  }
  if (failed.size > 0) return 1;

  const noticed = await playEach(await servePage([plantMistakes()]));
  for (const variant of VARIANTS) {
    const error = noticed.get(variant);
    if (!error) throw new Error(`${variant} passes with a wrong end state`);
    if (!error.shown.startsWith(PLANTED[variant].shows)) {
      throw new Error(`${variant} fails, but not for its planted mistake: ${error.message}`);
    }
    say(`ok   ${variant}: fails when its end state is wrong`);
  }
  return 0;
}

async function measure({ headless, restart }) {
  const reasons = admit();
  if (reasons.length > 0) return refuse(NAME, reasons);

  const runDir = join(WORK_DIR, 'runs/element-cost');
  const browser = await chromium.launch();
  const chrome = browser.version();
  await browser.close();
  const run = openRun(
    runDir,
    {
      git: { sha: gitSha() },
      settings: MEASURED,
      environment: describeEnvironment({ chrome, headless }),
    },
    { restart }
  );
  const { header, done } = run;
  buildPackages();
  const served = await servePage();
  try {
    const units = shuffledRounds({
      seed: header.seed,
      rounds: MEASURED.rounds,
      items: VARIANTS.flatMap((variant) => MEASURED.counts.map((count) => ({ variant, count }))),
    }).map(({ item, round }, index) => ({ id: index + 1, round, ...item }));
    const stopped = await measureUnits({
      run,
      units,
      measured: true,
      say,
      accessibility: headless ? undefined : () => accessibilityActive(),
      nameOf: ({ variant, count }) => `${variant} ${count}`,
      measure: async ({ variant, count }) => {
        const taken = await measureVariant(variant, count, {
          url: served.url,
          headless,
          size: MEASURED,
        });
        return taken.map((sample) => ({ library: variant, ...sample }));
      },
    });
    if (stopped.length > 0) return refuse(NAME, stopped);
  } finally {
    await served.close();
  }

  const { identity, ...rest } = header;
  const results = {
    schema: 1,
    suite: 'element-cost',
    kind: 'measured',
    ...rest,
    finishedAt: new Date().toISOString(),
    ...identity,
    libraries: libraryVersions(),
    // In the order they were taken.
    samples: done.flatMap(({ round, samples }) => samples.map((sample) => ({ round, ...sample }))),
  };
  const summary = Object.fromEntries(
    VARIANTS.map((variant) => [
      variant,
      Object.fromEntries(
        Object.entries(METRICS).flatMap(([metric, unit]) =>
          MEASURED.counts.map((count) => [
            `${metric}.${count}`,
            { unit, ...statistics(results, variant, `${metric}.${count}`) },
          ])
        )
      ),
    ])
  );
  const verdict = elementCostVerdict(summary);
  mkdirSync(RESULTS_DIR, { recursive: true });
  const file = join(RESULTS_DIR, `element-cost-${resultsName(results)}.json`);
  writeJson(file, { ...results, statistics: summary, rule: PASS_RULE, verdict });
  rmSync(runDir, { recursive: true });
  say(`wrote ${relative(REPO_ROOT, file)}`);
  for (const line of describeElementCostVerdict(verdict)) say(line);
  return 0;
}

async function main(argv) {
  const command = parseCommand(argv);
  return command.smoke ? smoke() : measure(command);
}

if (isEntryPoint(import.meta.url)) await runGuard(NAME, () => main(process.argv.slice(2)));
