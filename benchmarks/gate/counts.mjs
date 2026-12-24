#!/usr/bin/env node
// benchmarks/gate/counts.mjs — hold the benchmark implementation's work to a committed baseline:
// for each js-framework-benchmark operation, the DOM calls and document changes it makes and the
// signal recomputations, effect runs, flushes and template evaluations it causes, and the size of
// its bundle. None of them depends on how fast or busy the machine is, so this runs on every pull
// request, in Playwright's Chromium (pinned by the lockfile).
//
// Usage: node benchmarks/gate/counts.mjs   (pnpm run check:benchmark-counts)
// Exit: 0 the counts equal benchmarks/baselines/counts.json and the size is within its tolerance;
//       1 they differ; 2 the check could not run, repeated runs disagreed, or the planted
//       regression passed.
// Remedy: undo the extra work. When the change is intended (or removed work), record it with
// `pnpm bench:baseline counts --reason "<why>"` and commit both files it writes.
//
// The DOM is counted in the production bundle (gate/page-probe.js), the size is that bundle's, and
// the signal counts come from the runtime's own meters (`getPropagationStats` and the render
// profiler), which only a development build has. Every run repeats the measurement and requires
// identical counts, then measures the same implementation with `keyedRepeat` replaced by a list
// matched by position and requires the comparison to reject it.

import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isEntryPoint } from '../../scripts/lib/entry-point.mjs';
import { runGuard, UsageError } from '../../scripts/statebloom-guards/lib.mjs';
import { bundleEntry, gzipSize } from '../../scripts/statebloom-guards/size-budget.mjs';
import { BENCHMARKS_DIR, REPO_ROOT } from '../harness/config.mjs';
import { compareCounts } from './counts-compare.mjs';

export const COUNTS_BASELINE = join(BENCHMARKS_DIR, 'baselines/counts.json');
const REPEATS = 3;
export const BLIND = 'replacing keyedRepeat by an unkeyed list changes no count';
const ORIGIN = 'http://benchmark.test';

const ENTRY = join(BENCHMARKS_DIR, 'statebloom/src/main.ts');
const INSTRUMENTED = join(BENCHMARKS_DIR, 'gate/instrumented.ts');
const DEVELOPMENT = {
  minify: false,
  define: {
    'import.meta.env.DEV': 'true',
    'import.meta.env.PROD': 'false',
    'process.env.NODE_ENV': '"development"',
  },
};

/**
 * Each operation: the clicks that set it up, the click that is counted, and the rows it leaves. The
 * nine operations are upstream's, without its warm-up rounds, which only matter to a timing.
 */
const row = (n, target) => `tbody > tr:nth-of-type(${n}) ${target}`;
const OPERATIONS = {
  create: { setup: [], click: '#run', rows: 1000 },
  replace: { setup: ['#run'], click: '#run', rows: 1000 },
  update: { setup: ['#run'], click: '#update', rows: 1000 },
  select: {
    setup: ['#run', row(5, 'td:nth-of-type(2) > a')],
    click: row(2, 'td:nth-of-type(2) > a'),
    rows: 1000,
  },
  swap: { setup: ['#run'], click: '#swaprows', rows: 1000 },
  remove: { setup: ['#run'], click: row(4, 'td:nth-of-type(3) > a > span'), rows: 999 },
  createMany: { setup: [], click: '#runlots', rows: 10_000 },
  append: { setup: ['#run'], click: '#add', rows: 2000 },
  clear: { setup: ['#run'], click: '#clear', rows: 0 },
};

/** Replaces `keyedRepeat` by a list matched by position: the regression the gate must notice. */
const unkeyed = {
  name: 'unkeyed',
  setup(build) {
    build.onResolve({ filter: /^@statebloom\/view$/ }, ({ importer }) =>
      importer === ENTRY ? { path: 'unkeyed', namespace: 'planted' } : undefined
    );
    build.onLoad({ filter: /^unkeyed$/, namespace: 'planted' }, () => ({
      contents: `
        export * from '@statebloom/view';
        export const keyedRepeat = (items, _key, row) => Array.from(items, row);
      `,
      resolveDir: BENCHMARKS_DIR,
    }));
  },
};

/** Runs every operation in a fresh page and returns what `counter`, a page global, counted. */
async function countOperations(browser, script, counter) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.addInitScript({ path: join(BENCHMARKS_DIR, 'gate/page-probe.js') });
    const html = readFileSync(join(BENCHMARKS_DIR, 'statebloom/index.html'), 'utf8');
    await page.route('**/*', (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
      if (pathname === '/src/main.ts') {
        return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(script) });
      }
      return route.fulfill({ contentType: 'text/css', body: '' });
    });
    const counts = {};
    for (const [name, { setup, click, rows }] of Object.entries(OPERATIONS)) {
      await page.goto(`${ORIGIN}/`);
      await page.locator('#run').waitFor();
      const outcome = await page.evaluate(
        async ([setupClicks, countedClick, counterName]) => {
          const press = async (selector) => {
            document.querySelector(selector).click();
            // Two frames: whatever the click scheduled has rendered by then.
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve))
            );
          };
          for (const selector of setupClicks) await press(selector);
          window[counterName].reset();
          await press(countedClick);
          const measured = window[counterName].read();
          return { measured, rows: document.querySelectorAll('tbody > tr').length };
        },
        [setup, click, counter]
      );
      if (outcome.rows !== rows) {
        throw new Error(`${name} left ${outcome.rows} rows instead of ${rows}`);
      }
      counts[name] = outcome.measured;
    }
    if (errors.length > 0) throw new Error(`the page threw: ${errors.join('; ')}`);
    return counts;
  } finally {
    await page.close();
  }
}

/**
 * Builds the runtime, counts, and checks that the counts repeat. `blind` is true when the planted
 * regression has the same counts, which means the implementation is itself unkeyed or the counters
 * miss the difference.
 */
export async function measureCounts() {
  const built = spawnSync('pnpm', ['--filter', '@statebloom/view...', 'run', 'build'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  if (built.status !== 0) throw new Error('building @statebloom/view failed');
  const production = await bundleEntry(ENTRY);
  const development = await bundleEntry(INSTRUMENTED, DEVELOPMENT);
  const planted = await bundleEntry(ENTRY, { plugins: [unkeyed] });

  const browser = await chromium.launch();
  try {
    const once = async (script = production) => {
      const dom = await countOperations(browser, script, 'domCounts');
      const signals = await countOperations(browser, development, 'signalCounts');
      const operations = Object.fromEntries(
        Object.keys(OPERATIONS).map((name) => [name, { dom: dom[name], signals: signals[name] }])
      );
      return { bytes: gzipSize(production), operations };
    };
    const counts = await once();
    for (let repeat = 2; repeat <= REPEATS; repeat += 1) {
      const differences = compareCounts(counts, await once());
      if (differences.length > 0) {
        throw new Error(`run ${repeat} differs from run 1:\n  ${differences.join('\n  ')}`);
      }
    }
    const blind = compareCounts(counts, await once(planted)).length === 0;
    return { counts, blind };
  } finally {
    await browser.close();
  }
}

async function main() {
  if (!existsSync(COUNTS_BASELINE)) throw new UsageError(`${COUNTS_BASELINE} is missing.`);
  const baseline = JSON.parse(readFileSync(COUNTS_BASELINE, 'utf8'));
  const { counts, blind } = await measureCounts();
  const differences = compareCounts(baseline, counts);
  if (differences.length === 0) {
    if (blind) throw new Error(BLIND);
    console.log(
      `benchmark-counts: ${Object.keys(counts.operations).length} operations match the baseline in ${REPEATS} runs, ${counts.bytes} bytes gzip; an unkeyed list is rejected.`
    );
    return 0;
  }
  console.error(
    'benchmark-counts: the benchmark does different work than benchmarks/baselines/counts.json:'
  );
  for (const line of differences) console.error(`  ${line}`);
  console.error(
    'Undo the extra work, or record an intended change: pnpm bench:baseline counts --reason "<why>"'
  );
  return 1;
}

if (isEntryPoint(import.meta.url)) await runGuard('benchmark-counts', main);
