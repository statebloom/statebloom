// benchmarks/ab/driver.mjs — builds the two variants of a page, `benchmarks/statebloom` or
// `benchmarks/element-cost`, serves both from this process, and measures them in turn in one browser.

import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { build } from 'vite';
import { memoryPerElement } from '../element-cost/driver.mjs';
import { BENCHMARKS_DIR, MEMORY, REPO_ROOT, WORK_DIR } from '../harness/config.mjs';
import { generator, shuffle } from '../harness/schedule.mjs';
import {
  ELEMENT_COST,
  ELEMENT_MEMORY_ROUNDS,
  MEMORY_ROUNDS,
  STARTUP_ROUNDS,
  UPDATE,
} from './config.mjs';

/** Upstream's server sends a smaller file as it is. */
const COMPRESSED_FROM = 1024;

/**
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string, input?: Buffer }} [options]
 */
function run(command, args, { cwd = REPO_ROOT, input } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    input,
    maxBuffer: Infinity,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `\`${command} ${args.join(' ')}\` exited with ${result.status}\n${result.stdout}`
    );
  }
  return result.stdout;
}

/** The commit that `ref` names. */
export const commitOf = (ref) =>
  run('git', ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`])
    .toString()
    .trim();

/** Where the branch left `origin/main`. */
export const mergeBase = () => run('git', ['merge-base', 'HEAD', 'origin/main']).toString().trim();

const buildPackages = (root) =>
  run('pnpm', ['--filter', '@statebloom/view...', 'run', 'build'], { cwd: root });

/**
 * A copy of the repository at commit `sha` with its packages built, made once and kept. It is in a directory
 * named `build`, which the guards of this repository do not read.
 */
function checkoutOf(sha) {
  const dir = join(WORK_DIR, 'build', sha);
  const built = join(dir, '.built');
  if (existsSync(built)) return dir;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  run('tar', ['-x', '-C', dir], { input: run('git', ['archive', '--format=tar', sha]) });
  // Without scripts: the copy has no repository of its own, and a hook would go to this one.
  run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline', '--ignore-scripts'], {
    cwd: dir,
  });
  buildPackages(dir);
  writeFileSync(built, '');
  return dir;
}

/**
 * Builds `benchmarks/<name>` under `root` as an application would, and returns its files by name.
 * @param {string} name
 * @param {{ root?: string, plugins?: any[] }} [options]
 */
export async function bundle(name, { root = REPO_ROOT, plugins = [] } = {}) {
  const { output } = /** @type {any} */ (
    await build({
      configFile: false,
      root: join(root, 'benchmarks', name),
      base: './',
      logLevel: 'error',
      plugins,
      build: { write: false },
    })
  );
  return Object.fromEntries(
    output.map((file) => [
      file.fileName,
      Buffer.from(file.type === 'chunk' ? file.code : file.source),
    ])
  );
}

/** The page `name` as it is at commit `sha`. */
export const bundleCommit = (name, sha) => bundle(name, { root: checkoutOf(sha) });

/** The page `name` as it is in the working tree, built with the Vite `plugins`. */
export function bundleWorkingTree(name, plugins = []) {
  buildPackages(REPO_ROOT);
  return bundle(name, { plugins });
}

/** @param {Buffer} body */
const encode = (body) =>
  body.length >= COMPRESSED_FROM
    ? { body: brotliCompressSync(body), headers: { 'content-encoding': 'br' } }
    : { body, headers: {} };

/** The bytes a page load transfers, as upstream counts them: page and scripts, without headers. */
export const transferredBytes = (files) =>
  Object.values(files).reduce((sum, body) => sum + encode(body).body.length, 0);

const TYPES = { css: 'text/css', html: 'text/html', js: 'text/javascript' };

/** Serves each variant at `/<its index>/`, compressed. The shared stylesheet of upstream is empty here. */
export async function serve(variants) {
  const responses = new Map([['/css/currentStyle.css', encode(Buffer.alloc(0))]]);
  for (const [index, files] of variants.entries()) {
    for (const [name, body] of Object.entries(files)) {
      responses.set(`/${index}/${name}`, encode(body));
    }
  }
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost').pathname;
    const found = responses.get(url);
    if (found === undefined) return response.writeHead(404).end();
    return response
      .writeHead(200, {
        ...found.headers,
        'content-type': TYPES[extname(url).slice(1)],
        'content-length': found.body.length,
        // An isolated page has a clock of 5 µs instead of 100 µs, and may measure its memory.
        'cross-origin-opener-policy': 'same-origin',
        'cross-origin-embedder-policy': 'require-corp',
      })
      .end(found.body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    urls: variants.map((_, index) => `http://127.0.0.1:${port}/${index}/index.html`),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export const launch = () =>
  chromium.launch({
    // Chromium itself without a window. The headless shell, Playwright's default, cannot measure memory.
    channel: 'chromium',
    args: [
      '--js-flags=--expose-gc',
      // The browser would otherwise wait up to 20 s for a garbage collection of its own.
      '--enable-blink-features=ForceEagerMeasureMemory',
    ],
  });

/**
 * Opens `url` with an empty cache, which also gives the page a process of its own, and waits until
 * `ready` holds in it.
 */
async function openPage(browser, url, { script, ready }) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  if (script !== undefined) await page.addInitScript({ path: script });
  await page.goto(url);
  await page.waitForFunction(ready);
  return {
    page,
    async close() {
      await context.close();
      if (errors.length > 0) throw new Error(`the page threw: ${errors.join('; ')}`);
    },
  };
}

/** Opens `benchmarks/statebloom`, with the operations of `page.js` unless it is not `instrumented`. */
const openBenchmark = (browser, url, { instrumented = true } = {}) =>
  openPage(browser, url, {
    script: instrumented ? join(BENCHMARKS_DIR, 'ab/page.js') : undefined,
    ready: () => document.querySelector('#run') !== null,
  });

/** Opens `benchmarks/element-cost` with the variant that is compared. */
const openElementCost = (browser, url) =>
  openPage(browser, `${url}?variant=${ELEMENT_COST.variant}`, {
    script: undefined,
    ready: () => 'elementCost' in globalThis,
  });

/** Takes one value of A (0) and one of B (1) with `take`, in a random order. */
async function pair(random, take) {
  const taken = [];
  for (const variant of shuffle([0, 1], random)) taken[variant] = await take(variant);
  return taken;
}

/** Opens both pages with `open` in a random order, calls `take` with them, and closes them. */
async function withBoth(random, open, take) {
  const pages = await pair(random, open);
  const result = await take(pages.map(({ page }) => page));
  for (const opened of pages) await opened.close();
  return result;
}

/** Per round and operation its pairs, of `script` and of `total`. */
export async function measureUpdate(browser, urls, { seed, operations, rounds = UPDATE.rounds }) {
  const random = generator(seed);
  /** @type {Record<'script' | 'total', Record<string, [number, number][]>[]>} */
  const taken = { script: [], total: [] };
  const open = (variant) => openBenchmark(browser, urls[variant]);
  for (let round = 0; round < rounds; round += 1) {
    const [script, total] = await withBoth(random, open, async (pages) => {
      const samples = [{}, {}];
      for (const name of shuffle(operations, random)) {
        const { pairs, repeats } = UPDATE.operations[name];
        if (round === 0) {
          for (const page of pages) {
            await page.evaluate((id) => globalThis.ab.finishesInClick(id), name);
          }
        }
        const measured = [];
        for (let at = -UPDATE.warmups; at < pairs; at += 1) {
          const options = { name, repeats, seed: Math.floor(random() * 2 ** 32) };
          const both = await pair(random, (variant) =>
            pages[variant].evaluate((o) => globalThis.ab.sample(o.name, o.repeats, o.seed), options)
          );
          if (at >= 0) measured.push(both);
        }
        samples[0][name] = measured.map(([a, b]) => [a.script, b.script]);
        samples[1][name] = measured.map(([a, b]) => [a.total, b.total]);
      }
      return samples;
    });
    taken.script.push(script);
    taken.total.push(total);
  }
  return taken;
}

/** The page is idle this long before each garbage collection. Without it a reading moves by a fifth. */
const SETTLE_MS = 100;

/** Bytes `page` holds in each of the three states, without garbage, as upstream reads them. */
async function memoryOf(page) {
  const devtools = await page.context().newCDPSession(page);
  const held = {};
  for (const id of MEMORY) {
    await page.evaluate((state) => globalThis.ab.states[state](), id);
    for (let collection = 0; collection < 3; collection += 1) {
      await page.waitForTimeout(SETTLE_MS);
      await devtools.send('HeapProfiler.collectGarbage');
    }
    held[id] = await page.evaluate(
      async () => (await /** @type {any} */ (performance).measureUserAgentSpecificMemory()).bytes
    );
  }
  return held;
}

/** Per round and scenario one pair, in bytes. */
export async function measureMemory(browser, urls, { seed, rounds = MEMORY_ROUNDS }) {
  const random = generator(seed);
  const taken = [];
  for (let round = 0; round < rounds; round += 1) {
    const [a, b] = await pair(random, async (variant) => {
      const { page, close } = await openBenchmark(browser, urls[variant]);
      const held = await memoryOf(page);
      await close();
      return held;
    });
    taken.push(Object.fromEntries(MEMORY.map((id) => [id, [[a[id], b[id]]]])));
  }
  return taken;
}

/** Per round its pairs of page loads, in ms from the navigation to the first paint. */
export async function measureStartup(browser, urls, { seed, rounds = STARTUP_ROUNDS.rounds }) {
  const random = generator(seed);
  const load = async (variant) => {
    const { page, close } = await openBenchmark(browser, urls[variant], { instrumented: false });
    const handle = await page.waitForFunction(
      () => performance.getEntriesByName('first-paint')[0]?.startTime
    );
    const painted = await handle.jsonValue();
    await close();
    return painted;
  };
  // The first loads of a browser start its processes.
  for (const variant of [0, 1, 0, 1]) await load(variant);
  const taken = [];
  for (let round = 0; round < rounds; round += 1) {
    const pairs = [];
    for (let at = 0; at < STARTUP_ROUNDS.pairs; at += 1) pairs.push(await pair(random, load));
    taken.push({ startup: pairs });
  }
  return taken;
}

/** Per round and element count its pairs of mounts and of removals, in ms per element. */
export async function measureElementTimes(browser, urls, { seed, rounds = ELEMENT_COST.rounds }) {
  const { counts, elements, pairs, warmups } = ELEMENT_COST;
  const random = generator(seed);
  const open = (variant) => openElementCost(browser, urls[variant]);
  /** @type {Record<'mount' | 'remove', Record<string, [number, number][]>[]>} */
  const taken = { mount: [], remove: [] };
  for (let round = 0; round < rounds; round += 1) {
    const [mount, remove] = await withBoth(random, open, async (pages) => {
      const samples = [{}, {}];
      for (const count of shuffle(counts, random)) {
        const options = { count, cycles: elements / count, updateMs: 0 };
        const measured = [];
        for (let at = -warmups; at < pairs; at += 1) {
          const both = await pair(random, (variant) =>
            pages[variant].evaluate((o) => globalThis.elementCost.sample(o), options)
          );
          if (at >= 0) measured.push(both);
        }
        samples[0][`mount ${count}`] = measured.map(([a, b]) => [
          a.mountMs / elements,
          b.mountMs / elements,
        ]);
        samples[1][`remove ${count}`] = measured.map(([a, b]) => [
          a.removeMs / elements,
          b.removeMs / elements,
        ]);
      }
      return samples;
    });
    taken.mount.push(mount);
    taken.remove.push(remove);
  }
  return taken;
}

/** Per round and element count one pair, in bytes per element, each from a page of its own. */
export async function measureElementMemory(
  browser,
  urls,
  { seed, rounds = ELEMENT_MEMORY_ROUNDS }
) {
  const random = generator(seed);
  const taken = [];
  for (let round = 0; round < rounds; round += 1) {
    const held = {};
    for (const count of shuffle(ELEMENT_COST.counts, random)) {
      held[`memory ${count}`] = [
        await pair(random, async (variant) => {
          const { page, close } = await openElementCost(browser, urls[variant]);
          const devtools = await page.context().newCDPSession(page);
          const bytes = await memoryPerElement(page, devtools, count);
          await close();
          return bytes;
        }),
      ];
    }
    taken.push(held);
  }
  return taken;
}
