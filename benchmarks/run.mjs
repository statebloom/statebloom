#!/usr/bin/env node
// benchmarks/run.mjs — measure StateBloom beside Lit, Solid, Preact, Vue and React with
// js-framework-benchmark (keyed). Method and commands: benchmarks/README.md.
//
// Usage: node benchmarks/run.mjs [--smoke | --estimate] [--libraries a,b] [--headless] [--restart]
//   (pnpm bench)
//   (default)      the measured run. Refuses to start, or to go on after a round, on a machine that
//                  is not quiet (harness/preflight.mjs). Interrupted or refused, the same command
//                  continues where it stopped. Writes benchmarks/results/<time>-<sha>.json and
//                  <time>-<sha>.summary.json.
//   --smoke        one iteration of everything, headless, no preflight, to prove the harness works.
//                  Prints no timing, and nothing accepts its results file (under .work/).
//   --estimate     one iteration of everything for StateBloom alone, headless, then how long the
//                  measured run takes at most.
//   --libraries    measure only these (comma-separated). Without all six there is no verdict.
//   --headless     run Chrome headless (the default, like upstream's, shows its window)
//   --restart      discard an unfinished measured run instead of continuing it
// Exit: 0 done; 1 the machine is not quiet; 2 bad usage or a failure.

import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { isEntryPoint } from '../scripts/lib/entry-point.mjs';
import { runGuard, UsageError } from '../scripts/statebloom-guards/lib.mjs';
import {
  CHROME_VERSION,
  LIBRARIES,
  MEASURED,
  REPO_ROOT,
  RESULTS_DIR,
  SMOKE,
  SUBJECT,
  UPSTREAM,
  WORK_DIR,
} from './harness/config.mjs';
import { collectFacts, describeEnvironment, gitSha, judge } from './harness/preflight.mjs';
import { openRun, writeJson } from './harness/run-store.mjs';
import { estimateDuration, schedule } from './harness/schedule.mjs';
import { describeVerdict, summarize } from './harness/summary.mjs';
import {
  additionalRuns,
  checkImplementations,
  measure,
  prepare,
  startServer,
  versionOf,
} from './harness/upstream.mjs';

const say = (message) => console.log(`bench: ${message}`);

function parseCommand(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        smoke: { type: 'boolean', default: false },
        estimate: { type: 'boolean', default: false },
        headless: { type: 'boolean', default: false },
        restart: { type: 'boolean', default: false },
        libraries: { type: 'string' },
      },
    }));
  } catch (error) {
    throw new UsageError(error.message);
  }
  if (values.smoke && values.estimate)
    throw new UsageError('--smoke and --estimate exclude each other');
  const kind = values.smoke ? 'smoke' : values.estimate ? 'estimate' : 'measured';
  const libraries =
    values.libraries?.split(',') ?? (kind === 'estimate' ? [SUBJECT] : Object.keys(LIBRARIES));
  const unknown = libraries.filter((library) => !(library in LIBRARIES));
  if (unknown.length > 0) {
    throw new UsageError(
      `unknown library ${unknown.join(', ')}; there are ${Object.keys(LIBRARIES).join(', ')}`
    );
  }
  return {
    kind,
    libraries: [...new Set(libraries)],
    headless: values.headless || kind !== 'measured',
    restart: values.restart,
  };
}

function refuse(reasons) {
  console.error('bench: this machine is not ready for a measured run:');
  for (const reason of reasons) console.error(`  - ${reason}`);
  return 1;
}

/** Waits for the load of the build and the checks to drain; the reasons left after 15 minutes. */
async function waitUntilQuiet() {
  for (let waited = 0; ; waited += 1) {
    const reasons = judge(collectFacts());
    if (reasons.length === 0 || waited === 30) return reasons;
    if (waited === 0) say('waiting for the load of the preparation to drain');
    await new Promise((resolve) => setTimeout(resolve, 30_000));
  }
}

async function main(argv) {
  const { kind, libraries, headless, restart } = parseCommand(argv);
  const measured = kind === 'measured';
  const settings = measured ? MEASURED : SMOKE;
  if (measured) {
    const reasons = judge(collectFacts());
    if (reasons.length > 0) return refuse(reasons);
    // Keeps the display and the machine awake for as long as this process lives.
    spawn('caffeinate', ['-dims', '-w', String(process.pid)], { stdio: 'ignore' }).unref();
  }

  say(`preparing js-framework-benchmark ${UPSTREAM.tag} and Chrome ${CHROME_VERSION}`);
  const chrome = await prepare();
  const runDir = join(WORK_DIR, 'runs', kind);
  const run = openRun(
    runDir,
    {
      git: { sha: gitSha() },
      upstream: UPSTREAM,
      settings,
      libraries,
      environment: describeEnvironment({ chrome: CHROME_VERSION, headless }),
    },
    { restart: restart || !measured }
  );
  const { header, done } = run;
  const logFile = join(runDir, 'upstream.log');
  const server = await startServer(logFile);
  try {
    say(`checking that ${libraries.join(', ')} are keyed and run under a Content-Security-Policy`);
    checkImplementations({ port: server.port, libraries, chrome });

    const extra = await additionalRuns();
    const units = schedule({ seed: header.seed, settings, libraries, additionalRuns: extra });
    if (done.length > 0) say(`continuing after ${done.length} of ${units.length} units`);
    if (measured) {
      const reasons = await waitUntilQuiet();
      if (reasons.length > 0) return refuse(reasons);
    }
    let round = 0;
    for (const unit of units.slice(done.length)) {
      if (measured && unit.round !== round) {
        const facts = collectFacts();
        const reasons = judge(facts, { midRun: true });
        if (reasons.length > 0) {
          say(`stopped before round ${unit.round}; the same command continues from here`);
          return refuse(reasons);
        }
        round = unit.round;
        run.recordPreflight({ round, at: new Date().toISOString(), ...facts });
      }
      const started = performance.now();
      let samples;
      try {
        samples = await measure({ unit, server, chrome, headless, logFile });
      } catch (error) {
        throw new Error(`${unit.library} ${unit.benchmark}: ${error.message}`, { cause: error });
      }
      run.recordUnit({ ...unit, durationMs: Math.round(performance.now() - started), samples });
      say(`${unit.id}/${units.length} round ${unit.round} ${unit.benchmark} ${unit.library}`);
    }

    if (!measured) {
      const plan = schedule({
        seed: 0,
        settings: MEASURED,
        libraries: Object.keys(LIBRARIES),
        additionalRuns: extra,
      });
      const minutes = Math.ceil(estimateDuration(plan, done) / 60_000);
      say(
        `a measured run of all six libraries (${plan.length} units) takes at most about ${minutes} minutes`
      );
      if (kind === 'estimate') return 0;
    }

    const { identity, ...rest } = header;
    const results = {
      schema: 1,
      kind,
      ...rest,
      finishedAt: new Date().toISOString(),
      ...identity,
      libraries: Object.fromEntries(
        libraries.map((library) => [
          library,
          {
            directory: `keyed/${LIBRARIES[library]}`,
            version: versionOf(server.frameworks[library]),
          },
        ])
      ),
      // In the order they were taken.
      samples: done.flatMap(({ round: taken, library, samples }) =>
        samples.map((sample) => ({ round: taken, library, ...sample }))
      ),
    };
    const summary = summarize(results);
    const outDir = measured ? RESULTS_DIR : runDir;
    const name = measured
      ? `${results.finishedAt.slice(0, 16).replace(':', '')}-${results.git.sha.slice(0, 7)}`
      : 'smoke';
    mkdirSync(outDir, { recursive: true });
    const file = join(outDir, `${name}.json`);
    writeJson(file, results);
    writeJson(join(outDir, `${name}.summary.json`), summary);
    if (measured) {
      rmSync(runDir, { recursive: true });
      for (const line of describeVerdict(summary)) say(line);
    } else {
      say('the harness works; its timings mean nothing and are not shown');
    }
    say(`wrote ${relative(REPO_ROOT, file)} and its summary`);
    return 0;
  } finally {
    server.stop();
  }
}

if (isEntryPoint(import.meta.url)) await runGuard('bench', () => main(process.argv.slice(2)));
