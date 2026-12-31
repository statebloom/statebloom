// benchmarks/interactions/driver.mjs — builds and serves the page of the interaction scenarios, plays a
// scenario in Playwright's Chromium with real input, and checks the end state of every play.

import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { BENCHMARKS_DIR, REPO_ROOT } from '../harness/config.mjs';
import { quantile } from '../harness/summary.mjs';
import { DATA, SCENARIOS, VIEWPORT } from './config.mjs';

/** How long a play may take until its end state shows. A limit for a page that hangs, no budget. */
const DEADLINE_MS = 120_000;
const MIB = 1024 ** 2;

/** An end state that did not hold, or that held without the input. `shown` is what the page showed. */
export class EndStateError extends Error {
  constructor(message, shown) {
    super(message);
    this.shown = shown;
  }
}

const click = (name) => ({
  event: 'click',
  send: (page) => page.getByRole('button', { name, exact: true }).click(),
});

/**
 * Per scenario the input, the event the time starts at, and what the page shows at the end of the
 * `play`th play (`state` in src/).
 */
const INPUTS = {
  'filter-grid': {
    event: 'keydown',
    send: (page) => page.keyboard.press('2'),
    // 42, 420 to 429 and 4200 to 4299.
    expected: () => '"item 42": 111 items, first Item 42',
  },
  'open-dialog': {
    ...click('Edit'),
    expected: () => '"Edit item" with 3 fields, focus inside',
  },
  'scroll-rows': {
    event: 'wheel',
    async send(page) {
      const { x, y, width, height } = await page.locator('sb-table').boundingBox();
      await page.mouse.move(x + width / 2, y + height / 2);
      for (let sent = 0; sent < DATA.wheelEvents; sent += 1) {
        await page.mouse.wheel(0, DATA.wheelDelta);
      }
    },
    expected: () => `first in view Row ${(DATA.wheelEvents * DATA.wheelDelta) / DATA.rowHeight}`,
  },
  'write-during-sync': {
    ...click('Rename a note'),
    // The write is on the page while the sync is still running.
    expected: (play) => `Renamed ${play}, Receiving notes`,
  },
  'cold-store': {
    ...click('Open the store'),
    expected: () => `Open, ${DATA.firstNotes} notes, first Note 0`,
  },
};

/** Builds the packages the page is made of. */
export function buildPackages() {
  const built = spawnSync(
    'pnpm',
    ['--filter', '@statebloom/ui...', '--filter', '@statebloom/store...', 'run', 'build'],
    { cwd: REPO_ROOT, stdio: 'inherit' }
  );
  if (built.status !== 0) throw new Error('building the packages failed');
}

/** Builds the page with the Vite `plugins`, and serves it from this process. */
export async function servePage(plugins = []) {
  const { output } = /** @type {any} */ (
    await build({
      configFile: false,
      root: join(BENCHMARKS_DIR, 'interactions'),
      logLevel: 'error',
      plugins,
      build: { write: false, target: 'esnext', chunkSizeWarningLimit: Infinity },
      worker: { format: 'es' },
    })
  );
  const files = Object.fromEntries(
    output.map((file) => [`/${file.fileName}`, file.type === 'chunk' ? file.code : file.source])
  );
  files['/'] = files['/index.html'];
  // Loaded here and not at the top: it exists once the packages are built.
  const { servePolicyPage } = await import('../../packages/view/dist/policy-page.test.support.js');
  return servePolicyPage(files, { policy: () => undefined });
}

/** The version of the browser that measures. */
export async function browserVersion() {
  const browser = await chromium.launch();
  try {
    return browser.version();
  } finally {
    await browser.close();
  }
}

/** Opens the page of scenario `id` in a new browser with an empty profile on disk. */
async function openSession(id, { url, headless }) {
  const profile = mkdtempSync(join(tmpdir(), 'statebloom-interactions-'));
  let context;
  const close = async () => {
    await context?.close();
    rmSync(profile, { recursive: true, force: true });
  };
  try {
    context = await chromium.launchPersistentContext(profile, { headless, viewport: VIEWPORT });
    const page = context.pages()[0] ?? (await context.newPage());
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${url}?scenario=${id}`);
    await page.waitForFunction(() => 'interactions' in globalThis);
    const devtools = await context.newCDPSession(page);
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: SCENARIOS[id].cpuRate });
    return { page, devtools, errors, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** The JavaScript heap of the page in MiB, without garbage. A worker has a heap of its own. */
async function heapSize(devtools) {
  await devtools.send('HeapProfiler.collectGarbage');
  const { usedSize } = await devtools.send('Runtime.getHeapUsage');
  return usedSize / MIB;
}

/**
 * Plays scenario `id` once and returns its values by unit id. Throws an `EndStateError` when the page
 * shows the end state before the input, since the check would then hold for a scenario that does
 * nothing, or does not show it after the input within `deadlineMs`.
 */
async function playOnce(id, play, deadlineMs, { page, devtools, errors }) {
  const { event, send, expected } = INPUTS[id];
  const failOnPageError = () => {
    if (errors.length > 0) throw new Error(`the page threw: ${errors.join('; ')}`);
  };
  const state = () => page.evaluate(() => globalThis.interactions.state());
  const wanted = expected(play);
  await page.evaluate((count) => globalThis.interactions.prepare(count), play);
  if ((await state()) === wanted) {
    throw new EndStateError(`the page shows [${wanted}] before the input`, wanted);
  }
  await page.evaluate((args) => globalThis.interactions.arm(...args), [event, wanted, deadlineMs]);
  await send(page);
  const reading = await page.evaluate(() => globalThis.interactions.reading());
  failOnPageError();
  if (reading === null) {
    const shown = await state();
    throw new EndStateError(
      `the page shows [${shown}] after the input, and not [${wanted}]`,
      shown
    );
  }
  const memory = await heapSize(devtools);
  await page.evaluate(() => globalThis.interactions.finish());
  failOnPageError();
  const { measure } = SCENARIOS[id];
  const values = {
    [`${id}.${measure}`]: measure === 'frame' ? quantile(reading.frames, 0.95) : reading.paint,
    [`${id}.long-tasks`]: reading.longTasks,
    [`${id}.memory`]: memory,
  };
  for (const [name, value] of Object.entries(values)) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`${name} was not measured`);
  }
  return values;
}

/**
 * Plays scenario `id` `warmups` times without keeping the values and then `samples` times, and returns
 * `{ benchmark, values }` per unit.
 */
export async function playScenario(id, { warmups, samples, deadlineMs = DEADLINE_MS, ...served }) {
  const taken = [];
  let session;
  try {
    for (let play = 1; play <= warmups + samples; play += 1) {
      if (SCENARIOS[id].freshProfile) {
        await session?.close();
        session = undefined;
      }
      session ??= await openSession(id, /** @type {any} */ (served));
      const values = await playOnce(id, play, deadlineMs, session);
      if (play > warmups) taken.push(values);
    }
  } finally {
    await session?.close();
  }
  return Object.keys(taken[0]).map((benchmark) => ({
    benchmark,
    values: taken.map((values) => values[benchmark]),
  }));
}
