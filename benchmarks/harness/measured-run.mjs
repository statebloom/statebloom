// benchmarks/harness/measured-run.mjs — what every measured run does around its measurements: it is
// refused on a machine that is not quiet, keeps the machine awake, and measures round by round.

import { spawn } from 'node:child_process';
import { collectFacts, judge } from './preflight.mjs';

/**
 * Why a measured run may not start; empty when it may. Then the display and the machine stay awake for
 * as long as this process lives.
 */
export function admit() {
  const reasons = judge(collectFacts());
  if (reasons.length === 0) {
    spawn('caffeinate', ['-dims', '-w', String(process.pid)], { stdio: 'ignore' }).unref();
  }
  return reasons;
}

/** Prints the reasons and returns the exit status of a refusal. */
export function refuse(name, reasons) {
  console.error(`${name}: this machine is not ready for a measured run:`);
  for (const reason of reasons) console.error(`  - ${reason}`);
  return 1;
}

/** The facts of the machine, with what only a browser can tell when the run shows its window. */
async function gatherFacts(accessibility) {
  const facts = collectFacts();
  return accessibility ? { ...facts, accessibility: await accessibility() } : facts;
}

/** Waits for the load of the build and the checks to drain; the reasons left after 15 minutes. */
async function waitUntilQuiet(say, accessibility) {
  for (let waited = 0; ; waited += 1) {
    const reasons = judge(collectFacts());
    // The browser check only once the load allows a start: it opens a window.
    if (reasons.length === 0) return judge(await gatherFacts(accessibility));
    if (waited === 30) return reasons;
    if (waited === 0) say('waiting for the load of the preparation to drain');
    await new Promise((resolve) => setTimeout(resolve, 30_000));
  }
}

/**
 * Measures the `units` that `run` (run-store.mjs) does not have yet and records each. A `measured` run
 * first waits for a quiet machine and is judged again before every round. `accessibility`, given for a
 * run that shows its window, says whether Chrome has accessibility on. Returns why it stopped; empty
 * when every unit is done.
 * @returns {Promise<string[]>}
 */
export async function measureUnits({ run, units, measured, measure, nameOf, say, accessibility }) {
  const { done } = run;
  if (done.length > 0) say(`continuing after ${done.length} of ${units.length} units`);
  if (measured) {
    const reasons = await waitUntilQuiet(say, accessibility);
    if (reasons.length > 0) return reasons;
  }
  let round = 0;
  for (const unit of units.slice(done.length)) {
    if (measured && unit.round !== round) {
      const facts = await gatherFacts(accessibility);
      const reasons = judge(facts, { midRun: true });
      if (reasons.length > 0) {
        say(`stopped before round ${unit.round}; the same command continues from here`);
        return reasons;
      }
      round = unit.round;
      run.recordPreflight({ round, at: new Date().toISOString(), ...facts });
    }
    const started = performance.now();
    let samples;
    try {
      samples = await measure(unit);
    } catch (error) {
      throw new Error(`${nameOf(unit)}: ${error.message}`, { cause: error });
    }
    run.recordUnit({ ...unit, durationMs: Math.round(performance.now() - started), samples });
    say(`${unit.id}/${units.length} round ${unit.round} ${nameOf(unit)}`);
  }
  return [];
}

/** The file name of a finished run without its extension: `<time>-<sha>`. */
export const resultsName = ({ finishedAt, git }) =>
  `${finishedAt.slice(0, 16).replace(':', '')}-${git.sha.slice(0, 7)}`;
