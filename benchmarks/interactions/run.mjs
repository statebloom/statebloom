#!/usr/bin/env node
// benchmarks/interactions/run.mjs — measure five interactions with real components, from the input to
// the painted result, in Playwright's Chromium. What each one measures and what not:
// benchmarks/README.md, "Interactions".
//
// Usage: node benchmarks/interactions/run.mjs [--smoke] [--headless] [--restart]
//   (pnpm bench:interactions)
//   (default)   the measured run. Refuses to start in CI and on a machine that is not quiet
//               (harness/preflight.mjs), before anything is built and before a browser starts, and
//               checks again before every round. Interrupted or refused, the same command continues
//               where it stopped. Writes benchmarks/results/interactions-<time>-<sha>.json.
//   --smoke     every scenario once, after one warm-up, headless and without the preflight. Prints for
//               each whether its end state held, and neither prints nor writes a time. Then plays them
//               again with a mistake in each (planted.mjs), and requires every one to fail for it.
//   --headless  run the measured browser headless (the default shows its window)
//   --restart   discard an unfinished measured run instead of continuing it
// Exit: 0 done, or every end state held; 1 the machine is not ready, or an end state did not hold;
//       2 bad usage or a failure, or a planted mistake that was not noticed.

import { mkdirSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { isEntryPoint } from '../../scripts/lib/entry-point.mjs';
import { runGuard, UsageError } from '../../scripts/statebloom-guards/lib.mjs';
import { REPO_ROOT, RESULTS_DIR, SUBJECT, WORK_DIR } from '../harness/config.mjs';
import { accessibilityActive } from '../harness/accessibility.mjs';
import { admit, measureUnits, refuse, resultsName } from '../harness/measured-run.mjs';
import { describeEnvironment, gitSha } from '../harness/preflight.mjs';
import { openRun, writeJson } from '../harness/run-store.mjs';
import { shuffledRounds } from '../harness/schedule.mjs';
import { interactionStatistics } from '../harness/summary.mjs';
import { MEASURED, SCENARIOS, settingsOf, SMOKE } from './config.mjs';
import {
  browserVersion,
  buildPackages,
  EndStateError,
  playScenario,
  servePage,
} from './driver.mjs';
import { PLANTED, plantMistakes } from './planted.mjs';

const NAME = 'bench:interactions';
/** How long a page with a planted mistake may take to show it. It never shows the right end state. */
const PLANTED_DEADLINE_MS = 10_000;
const say = (message) => console.log(`${NAME}: ${message}`);

function parseCommand(argv) {
  try {
    return parseArgs({
      args: argv,
      options: {
        smoke: { type: 'boolean', default: false },
        headless: { type: 'boolean', default: false },
        restart: { type: 'boolean', default: false },
      },
    }).values;
  } catch (error) {
    throw new UsageError(error.message);
  }
}

/** Plays every scenario once on the page `served`. Returns the end states that did not hold, by scenario. */
async function playEach(served, options) {
  const failed = new Map();
  try {
    for (const id of Object.keys(SCENARIOS)) {
      try {
        await playScenario(id, { ...SMOKE, ...options, url: served.url, headless: true });
      } catch (error) {
        if (!(error instanceof EndStateError)) throw new Error(id, { cause: error });
        failed.set(id, error);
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
  for (const id of Object.keys(SCENARIOS)) {
    const error = failed.get(id);
    if (error) console.error(`${NAME}: FAIL ${id}: ${error.message}`);
    else say(`ok   ${id}: the end state held after the input and not before it`);
  }
  if (failed.size > 0) return 1;

  const noticed = await playEach(await servePage([plantMistakes()]), {
    deadlineMs: PLANTED_DEADLINE_MS,
  });
  for (const id of Object.keys(SCENARIOS)) {
    const error = noticed.get(id);
    if (!error) throw new Error(`${id} passes with a wrong end state`);
    if (!error.shown.startsWith(PLANTED[id].shows)) {
      throw new Error(`${id} fails, but not for its planted mistake: ${error.message}`);
    }
    say(`ok   ${id}: fails when its end state is wrong`);
  }
  return 0;
}

async function measure({ headless, restart }) {
  const reasons = admit();
  if (reasons.length > 0) return refuse(NAME, reasons);

  const runDir = join(WORK_DIR, 'runs/interactions');
  const run = openRun(
    runDir,
    {
      git: { sha: gitSha() },
      settings: settingsOf(MEASURED),
      environment: describeEnvironment({ chrome: await browserVersion(), headless }),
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
      items: Object.keys(SCENARIOS),
    }).map(({ item, round }, index) => ({ id: index + 1, round, scenario: item }));
    const stopped = await measureUnits({
      run,
      units,
      measured: true,
      say,
      accessibility: headless ? undefined : () => accessibilityActive(),
      nameOf: ({ scenario }) => scenario,
      measure: ({ scenario }) => playScenario(scenario, { ...MEASURED, url: served.url, headless }),
    });
    if (stopped.length > 0) return refuse(NAME, stopped);
  } finally {
    await served.close();
  }

  const { identity, ...rest } = header;
  const results = {
    schema: 1,
    suite: 'interactions',
    kind: 'measured',
    ...rest,
    finishedAt: new Date().toISOString(),
    ...identity,
    // In the order they were taken.
    samples: done.flatMap(({ round, samples }) =>
      samples.map((sample) => ({ round, library: SUBJECT, ...sample }))
    ),
  };
  mkdirSync(RESULTS_DIR, { recursive: true });
  const file = join(RESULTS_DIR, `interactions-${resultsName(results)}.json`);
  writeJson(file, { ...results, statistics: interactionStatistics(results) });
  rmSync(runDir, { recursive: true });
  say(`wrote ${relative(REPO_ROOT, file)}`);
  return 0;
}

async function main(argv) {
  const command = parseCommand(argv);
  return command.smoke ? smoke() : measure(command);
}

if (isEntryPoint(import.meta.url)) await runGuard(NAME, () => main(process.argv.slice(2)));
