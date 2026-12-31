// benchmarks/harness/upstream.mjs — prepares js-framework-benchmark under `benchmarks/.work/` and
// runs its own programs: the server, the keyed and CSP checks and the process that measures one
// benchmark. None of upstream's code is copied into this repository or changed; the only thing
// added to its checkout is `frameworks/keyed/statebloom`, built here from the workspace packages.

import { fork, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import {
  BENCHMARKS_DIR,
  CHROME_VERSION,
  LIBRARIES,
  OPERATIONS,
  MEMORY,
  PAGE_LOAD,
  REPO_ROOT,
  STARTUP,
  SUBJECT,
  TRANSFERRED,
  UPSTREAM,
  WORK_DIR,
} from './config.mjs';

const CHECKOUT = join(WORK_DIR, 'js-framework-benchmark');
const DRIVER = join(CHECKOUT, 'webdriver-ts');
const CHROME_DIR = join(WORK_DIR, 'chrome');
const PREPARED = join(WORK_DIR, 'prepared.json');
const UNIT_TIMEOUT_MS = 10 * 60_000;

const frameworkDir = (library) => join(CHECKOUT, 'frameworks/keyed', LIBRARIES[library]);
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`\`${command} ${args.join(' ')}\` exited with ${result.status}`);
  }
}

function output(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env });
  if (result.error) throw result.error;
  return { status: result.status, text: `${result.stdout}${result.stderr}` };
}

/** Fetches the pinned commit and only the directories a run uses. Git verifies the content. */
function fetchUpstream(others) {
  if (!existsSync(join(CHECKOUT, '.git'))) {
    mkdirSync(CHECKOUT, { recursive: true });
    run('git', ['init', '--quiet'], CHECKOUT);
    run('git', ['remote', 'add', 'origin', UPSTREAM.url], CHECKOUT);
  }
  const paths = ['/*', '!/frameworks/', ...others.map((name) => `/frameworks/keyed/${name}/`)];
  run('git', ['sparse-checkout', 'set', '--no-cone', ...paths], CHECKOUT);
  run(
    'git',
    ['fetch', '--quiet', '--depth=1', '--filter=blob:none', 'origin', UPSTREAM.commit],
    CHECKOUT
  );
  run('git', ['checkout', '--quiet', '--detach', UPSTREAM.commit], CHECKOUT);
}

/**
 * Downloads the checkout, its dependencies from upstream's own lockfiles (install scripts off), the
 * pinned Chrome and the other libraries' production builds. Skipped when the pins have not changed.
 */
function prepareDownloads() {
  const pins = JSON.stringify({ UPSTREAM, CHROME_VERSION, LIBRARIES });
  if (existsSync(PREPARED) && readFileSync(PREPARED, 'utf8') === pins) return;
  const others = Object.keys(LIBRARIES).filter((library) => library !== SUBJECT);
  fetchUpstream(others.map((library) => LIBRARIES[library]));
  const install = (dir) => run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], dir);
  install(join(CHECKOUT, 'server'));
  install(DRIVER);
  run('npm', ['run', 'compile'], DRIVER);
  run(
    join(DRIVER, 'node_modules/.bin/browsers'),
    ['install', `chrome@${CHROME_VERSION}`, '--path', CHROME_DIR],
    DRIVER
  );
  for (const library of others) {
    install(frameworkDir(library));
    run('npm', ['run', 'build-prod'], frameworkDir(library));
  }
  writeFileSync(PREPARED, pins);
}

/** Builds the workspace packages and our implementation, as an application would: `vite build`. */
async function buildStatebloom() {
  run('pnpm', ['--filter', '@statebloom/view...', 'run', 'build'], REPO_ROOT);
  const dir = frameworkDir(SUBJECT);
  const { version, license } = readJson(join(REPO_ROOT, 'packages/view/package.json'));
  const name = 'js-framework-benchmark-statebloom';
  rmSync(join(dir, 'dist'), { recursive: true, force: true });
  await build({
    configFile: false,
    root: join(BENCHMARKS_DIR, 'statebloom'),
    base: `/frameworks/keyed/${LIBRARIES[SUBJECT]}/dist/`,
    build: { outDir: join(dir, 'dist'), emptyOutDir: true },
    logLevel: 'warn',
  });
  const manifest = {
    name,
    version,
    private: true,
    license,
    'js-framework-benchmark': {
      frameworkVersion: version,
      frameworkHomeURL: 'https://docs.statebloom.dev/',
      repoURL: 'https://github.com/statebloom/statebloom',
      customURL: '/dist',
      language: 'TypeScript',
    },
  };
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  // Upstream's server lists only directories that also have a lockfile. The build has no
  // dependencies left, so this one is empty.
  const lock = { name, version, lockfileVersion: 3, requires: true, packages: { '': { name } } };
  writeFileSync(join(dir, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
}

/** The Chrome binary, after checking that it is the pinned version. */
function chromeBinary() {
  const listed = output(
    join(DRIVER, 'node_modules/.bin/browsers'),
    ['list', '--path', CHROME_DIR],
    DRIVER
  );
  const line = listed.text
    .split('\n')
    .find((entry) => entry.startsWith(`chrome@${CHROME_VERSION} `));
  const path = line?.slice(line.indexOf(') ') + 2).trim();
  if (path === undefined || !existsSync(path)) {
    throw new Error(`Chrome ${CHROME_VERSION} is not installed under ${CHROME_DIR}`);
  }
  const reported = output(path, ['--version']).text;
  if (!reported.includes(CHROME_VERSION)) {
    throw new Error(`${path} reports "${reported.trim()}"; ${CHROME_VERSION} is pinned`);
  }
  return path;
}

/** Everything a run needs, downloaded and built. Returns the path of the Chrome binary. */
export async function prepare() {
  mkdirSync(WORK_DIR, { recursive: true });
  prepareDownloads();
  await buildStatebloom();
  return chromeBinary();
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, 'localhost', () => {
      const { port } = /** @type {import('node:net').AddressInfo} */ (probe.address());
      probe.close(() => resolve(port));
    });
  });
}

/**
 * Starts upstream's server on a free port. `frameworks` holds its own description of each library
 * (URL, version, shadow root), keyed by our names; `stop` ends the server.
 */
export async function startServer(logFile) {
  const port = await freePort();
  const log = openSync(logFile, 'a');
  const server = spawn(process.execPath, ['--import', 'tsx', 'index.ts'], {
    cwd: join(CHECKOUT, 'server'),
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', log, log],
  });
  const stop = () => server.kill();
  process.once('exit', stop);
  const origin = `http://localhost:${port}`;
  try {
    for (let attempt = 0; ; attempt += 1) {
      if (server.exitCode !== null || attempt === 100) {
        throw new Error(`js-framework-benchmark's server did not start; see ${logFile}`);
      }
      const up = await fetch(`${origin}/ls`).then(
        (response) => response.ok,
        () => false
      );
      if (up) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const { initializeFrameworks } = await import(
      pathToFileURL(join(DRIVER, 'dist/common.js')).href
    );
    const listed = await initializeFrameworks({ host: 'localhost', port });
    const frameworks = {};
    for (const [library, directory] of Object.entries(LIBRARIES)) {
      const data = listed.find((entry) => entry.keyed && entry.name === directory);
      if (data === undefined) throw new Error(`the server does not list keyed/${directory}`);
      frameworks[library] = data;
    }
    return { port, origin, frameworks, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

/** The version in upstream's name for a library: `lit-v3.2.0-keyed`. */
export const versionOf = (framework) =>
  /-v(.+)-keyed$/.exec(framework.fullNameWithKeyedAndVersion)?.[1] ?? 'unknown';

/**
 * Runs upstream's `isKeyed` (markup and row identity) and `isCSPCompliant` checks on `libraries`.
 * `isKeyed` also exits 0 after some errors, so each library's own "keyed" line is required too.
 */
export function checkImplementations({ port, libraries, chrome }) {
  const names = libraries.map((library) => `keyed/${LIBRARIES[library]}`);
  const check = (program) => {
    const { status, text } = output(
      process.execPath,
      [`dist/${program}.js`, '--headless', '--chromeBinary', chrome, ...names],
      DRIVER,
      { ...process.env, PORT: String(port) }
    );
    if (status !== 0) throw new Error(`upstream's ${program} check failed:\n${text}`);
    return text;
  };
  const keyed = check('isKeyed');
  for (const library of libraries) {
    const line = keyed.split('\n').find((entry) => entry.startsWith(`${LIBRARIES[library]}-v`));
    if (!line?.includes("It'll appear as keyed")) {
      throw new Error(`upstream's isKeyed check did not pass for ${library}:\n${keyed}`);
    }
  }
  const csp = check('isCSPCompliant');
  for (const name of names) {
    if (!csp.includes(`checking ${name}`) || csp.includes('CSP test failed')) {
      throw new Error(`upstream's CSP check did not pass for ${name}:\n${csp}`);
    }
  }
}

/** Upstream's extra runs per operation; throws when its benchmarks are not the ones we expect. */
export async function additionalRuns() {
  const common = await import(pathToFileURL(join(DRIVER, 'dist/benchmarksCommon.js')).href);
  const upstream = common.benchmarkInfos.map((info) => info.id).toSorted();
  const ours = [...OPERATIONS, ...MEMORY, PAGE_LOAD].toSorted();
  if (upstream.join() !== ours.join()) {
    throw new Error(`upstream's benchmarks (${upstream}) differ from config.mjs (${ours})`);
  }
  return Object.fromEntries(
    common.cpuBenchmarkInfosArray.map((info) => [info.id, info.additionalNumberOfRuns])
  );
}

/**
 * Measures one unit with upstream's own measuring process, the one its command line forks, and
 * returns `{ benchmark, values }` samples. Durations and memory are upstream's numbers. A CPU
 * operation's sample also holds, value for value, upstream's `script` (running JavaScript) and
 * `paint` (style, layout and paint) parts of each duration, which nothing judges. The
 * transferred bytes are read from its server, which counts them while the page loads, because the
 * process rounds them to 0.1 kB.
 */
export async function measure({ unit, server, chrome, headless, logFile }) {
  const { config } = await import(pathToFileURL(join(DRIVER, 'dist/common.js')).href);
  const program =
    unit.benchmark === PAGE_LOAD ? 'forkedBenchmarkRunnerSize' : 'forkedBenchmarkRunnerPuppeteer';
  const traces = 'traces';
  rmSync(join(DRIVER, traces), { recursive: true, force: true });
  mkdirSync(join(DRIVER, traces));
  const log = openSync(logFile, 'a');
  const child = fork(`dist/${program}.js`, { cwd: DRIVER, stdio: ['ignore', log, log, 'ipc'] });
  const reply = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`no answer within ${UNIT_TIMEOUT_MS / 60_000} minutes`));
    }, UNIT_TIMEOUT_MS);
    const settle = (finish) => (value) => {
      clearTimeout(timer);
      finish(value);
    };
    child.once('message', settle(resolve));
    child.once('error', settle(reject));
    child.once('exit', (code) => settle(reject)(new Error(`it exited with ${code}, no result`)));
    child.send({
      config,
      framework: server.frameworks[unit.library],
      benchmarkId: unit.benchmark,
      benchmarkOptions: {
        host: 'localhost',
        port: server.port,
        browser: 'chrome',
        chromeBinaryPath: chrome,
        headless,
        batchSize: unit.iterations,
        allowThrottling: true,
        resultsDirectory: 'results',
        tracesDirectory: traces,
      },
    });
  });
  if (reply.error || !reply.result?.length) {
    throw new Error(`${reply.error ?? 'no result'}; see ${logFile}`);
  }
  if (OPERATIONS.includes(unit.benchmark)) {
    const part = (name) => reply.result.map((result) => result[name]);
    return [
      {
        benchmark: unit.benchmark,
        values: part('total'),
        script: part('script'),
        paint: part('paint'),
      },
    ];
  }
  if (unit.benchmark !== PAGE_LOAD) return [{ benchmark: unit.benchmark, values: reply.result }];
  const paint = reply.result.find((entry) => entry.benchmark.id === STARTUP);
  const size = await fetch(`${server.origin}/sizeInfo`).then((response) => response.json());
  return [
    { benchmark: STARTUP, values: [paint.result] },
    { benchmark: TRANSFERRED, values: [size.size_compressed] },
  ];
}
