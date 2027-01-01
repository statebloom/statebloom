// benchmarks/harness/preflight.mjs — whether this machine is quiet enough to measure on, and the
// description of it that a results file carries. `collectFacts` reads the machine; `judge` is pure.

import { spawnSync } from 'node:child_process';
import { cpus, loadavg, release, totalmem } from 'node:os';
import { REPO_ROOT } from './config.mjs';

/** The 1- and 5-minute load averages may not exceed this many running threads per logical core. */
export const MAX_LOAD_PER_CORE = 0.2;

// The main executable of a browser, as `ps` prints it. Helpers and system agents of Safari run on
// every Mac and are not matched.
const BROWSER =
  /\/(Arc|Brave Browser|Chromium|Firefox|Google Chrome(?:(?! Helper)[\w ])*|Microsoft Edge|Nightly|Opera|Orion|Playwright|Safari|Vivaldi|Zen)\.app\/Contents\/MacOS\/|\/chrome-headless-shell$/;

function run(command, args) {
  const result = spawnSync(command, args, { cwd: REPO_ROOT, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with ${result.status}: ${result.stderr}`);
  }
  return result.stdout.trim();
}

/** The names of the browsers in the output of `ps -axo comm=`, each once. */
export function browsersIn(processList) {
  const names = processList
    .split('\n')
    .map((line) => BROWSER.exec(line.trim()))
    .filter((match) => match !== null)
    .map((match) => match[1] ?? 'chrome-headless-shell');
  return [...new Set(names)];
}

/** What `pmset -g therm` reports: a limited CPU speed or a warning level means throttling. */
export function isThrottled(report) {
  const limit = /CPU_Speed_Limit\s*=\s*(\d+)/.exec(report);
  if (limit !== null && Number(limit[1]) < 100) return true;
  return /(?:thermal|performance) warning level[^\n]*?[=:]\s*[1-9]/i.test(report);
}

/** The state of the machine now. Power and thermal state are read with macOS's `pmset`. */
export function collectFacts(env = process.env) {
  const isMac = process.platform === 'darwin';
  const [load1, load5] = loadavg();
  return {
    platform: process.platform,
    ci: Boolean(env.CI),
    cores: cpus().length,
    load1,
    load5,
    browsers: isMac ? browsersIn(run('ps', ['-axo', 'comm='])) : [],
    onMainsPower: isMac && /'AC Power'/.test(run('pmset', ['-g', 'batt'])),
    lowPowerMode: isMac && /^\s*lowpowermode\s+1/m.test(run('pmset', ['-g'])),
    throttled: isMac && isThrottled(run('pmset', ['-g', 'therm'])),
    uncommitted: run('git', ['status', '--porcelain']) !== '',
  };
}

/**
 * Why a measured run may not proceed; empty when it may. `midRun` leaves out the load average, which
 * the run itself raises, and the working tree, which was checked when the run started.
 * @returns {string[]}
 */
export function judge(facts, { midRun = false } = {}) {
  if (facts.ci) return ['CI is set in the environment; timing never runs in CI'];
  if (facts.platform !== 'darwin') {
    return ['power and thermal state can only be read on macOS, so this machine cannot be judged'];
  }
  const reasons = [];
  const limit = MAX_LOAD_PER_CORE * facts.cores;
  if (!midRun && Math.max(facts.load1, facts.load5) > limit) {
    reasons.push(
      `load average ${facts.load1.toFixed(1)} (1 min), ${facts.load5.toFixed(1)} (5 min); the limit is ${limit.toFixed(1)}. Stop other work and wait.`
    );
  }
  if (facts.browsers.length > 0) {
    reasons.push(`other browsers are running: ${facts.browsers.join(', ')}. Quit them.`);
  }
  if (facts.accessibility) {
    reasons.push(
      'Chrome turns accessibility on here, which changes what is measured. Quit the apps listed under System Settings > Privacy & Security > Accessibility, or switch them off there.'
    );
  }
  if (!facts.onMainsPower) reasons.push('the machine is not on mains power');
  if (facts.lowPowerMode) reasons.push('Low Power Mode is on');
  if (facts.throttled) reasons.push('macOS reports a thermal or performance limit; let it cool');
  if (!midRun && facts.uncommitted) {
    reasons.push('the working tree has uncommitted changes, so no commit describes what would run');
  }
  return reasons;
}

/** The machine and toolchain, recorded in the results. */
export function describeEnvironment({ chrome, headless }) {
  const isMac = process.platform === 'darwin';
  return {
    hardware: isMac ? run('sysctl', ['-n', 'hw.model']) : process.arch,
    cpu: cpus()[0]?.model ?? 'unknown',
    cores: cpus().length,
    memoryGiB: Math.round(totalmem() / 1024 ** 3),
    os: isMac ? `macOS ${run('sw_vers', ['-productVersion'])}` : `${process.platform} ${release()}`,
    osBuild: isMac ? run('sw_vers', ['-buildVersion']) : release(),
    node: process.version,
    chrome,
    headless,
  };
}

export const gitSha = () => run('git', ['rev-parse', 'HEAD']);
