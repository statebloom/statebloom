#!/usr/bin/env node
// benchmarks/gate/counts.mjs — hold the work of three pages to a committed baseline. For each
// operation: the DOM calls and document changes it makes and the signal recomputations, effect runs,
// flushes, template evaluations and, for its own list, item templates it causes. The first page is the benchmark implementation with the
// nine js-framework-benchmark operations, and its bundle size is held too. The second
// (components-page.ts) uses published components: a table of 100,000 rows and 20 columns, or 200, a
// validated form and a dialog; for it the calls of cell functions and the renders of each component
// are counted as well. The third (watched-rows.ts) is a list whose rows change through `watch()`. None of these depends on how fast or busy the machine is, so this runs on
// every pull request, in Playwright's Chromium (pinned by the lockfile).
//
// Usage: node benchmarks/gate/counts.mjs   (pnpm run check:bench-counts)
// Exit: 0 the counts equal benchmarks/baselines/counts.json and the size is within its tolerance;
//       1 they differ; 2 the check could not run, repeated runs disagreed, or a planted
//       regression passed.
// Remedy: undo the extra work. When the change is intended (or removed work), record it with
// `pnpm bench:baseline counts --reason "<why>"` and commit both files it writes.
//
// The DOM, the cell functions and the renders are counted in the production bundle
// (gate/page-probe.js, components-page.ts), the size is that bundle's, and the signal counts come
// from the runtime's own meters (`getPropagationStats` and the render profiler), which only a
// development build has. Every run repeats the measurement and requires identical counts, then
// plants each regression of `PLANTED` in a bundle of its own and requires the counts to show it: a
// list matched by position in place of `keyedRepeat`, a row pool that is rebuilt on every scroll, a
// field that renders twice and a dialog that renders its page.

import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isEntryPoint } from '../../scripts/lib/entry-point.mjs';
import { runGuard, UsageError } from '../../scripts/statebloom-guards/lib.mjs';
import { bundleEntry, gzipSize } from '../../scripts/statebloom-guards/size-budget.mjs';
import { BENCHMARKS_DIR, REPO_ROOT } from '../harness/config.mjs';
import { compareCounts } from './counts-compare.mjs';

export const COUNTS_BASELINE = join(BENCHMARKS_DIR, 'baselines/counts.json');
const REPEATS = 3;
/** What a run says about the planted regressions that its counts did not show. */
export const blindMessage = (blind) => `no count shows ${blind.join(', or ')}`;
const ORIGIN = 'http://benchmark.test';

const ENTRY = join(BENCHMARKS_DIR, 'statebloom/src/main.ts');
const INSTRUMENTED = join(BENCHMARKS_DIR, 'gate/instrumented.ts');
const COMPONENTS = join(BENCHMARKS_DIR, 'gate/components-page.ts');
const COMPONENTS_INSTRUMENTED = join(BENCHMARKS_DIR, 'gate/components-instrumented.ts');
const WATCHED = join(BENCHMARKS_DIR, 'gate/watched-rows.ts');
const WATCHED_INSTRUMENTED = join(BENCHMARKS_DIR, 'gate/watched-rows-instrumented.ts');
const DEVELOPMENT = {
  minify: false,
  define: {
    'import.meta.env.DEV': 'true',
    'import.meta.env.PROD': 'false',
    'process.env.NODE_ENV': '"development"',
  },
};

/** Two frames: whatever the last action scheduled has rendered by then. */
const settle = (page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  );

/** A click from the page's own script, so that no pointer moves over the rows. */
const press = async (page, selector) => {
  await page.evaluate((target) => document.querySelector(target).click(), selector);
  await settle(page);
};

/**
 * One operation of the benchmark implementation: the clicks that set it up, the click that is
 * counted, and the rows it leaves.
 */
const benchmarkOperation = (setup, click, rows) => ({
  setup: async (page) => {
    for (const selector of setup) await press(page, selector);
  },
  act: (page) => page.evaluate((target) => document.querySelector(target).click(), click),
  state: (page) => page.evaluate(() => document.querySelectorAll('tbody > tr').length),
  expected: rows,
});

/** The nine operations of upstream, without its warm-up rounds, which only matter to a timing. */
const row = (n, target) => `tbody > tr:nth-of-type(${n}) ${target}`;
const BENCHMARK_OPERATIONS = {
  create: benchmarkOperation([], '#run', 1000),
  replace: benchmarkOperation(['#run'], '#run', 1000),
  update: benchmarkOperation(['#run'], '#update', 1000),
  select: benchmarkOperation(
    ['#run', row(5, 'td:nth-of-type(2) > a')],
    row(2, 'td:nth-of-type(2) > a'),
    1000
  ),
  swap: benchmarkOperation(['#run'], '#swaprows', 1000),
  remove: benchmarkOperation(['#run'], row(4, 'td:nth-of-type(3) > a > span'), 999),
  createMany: benchmarkOperation([], '#runlots', 10_000),
  append: benchmarkOperation(['#run'], '#add', 2000),
  clear: benchmarkOperation(['#run'], '#clear', 0),
};

const GRID = 'sb-table [role="grid"]';
const scrollBy = async (page, pixels) => {
  await page.evaluate(
    ([grid, by]) => (document.querySelector(grid).scrollTop += by),
    [GRID, pixels]
  );
};
const scrollSideways = async (page, pixels) => {
  await page.evaluate(
    ([grid, by]) => (document.querySelector(grid).scrollLeft += by),
    [GRID, pixels]
  );
};
/** Starts far from the top, where rows are kept above and below the view. */
const scrollToMiddle = async (page) => {
  await scrollBy(page, 1000 * 32);
  await settle(page);
};
/** The same with 200 columns of 120px, scrolled to the 21st: columns are kept on both sides too. */
const scrollWideToMiddle = async (page) => {
  await page.evaluate(() => /** @type {any} */ (window).widenTable());
  await settle(page);
  await scrollSideways(page, 20 * 120);
  await scrollToMiddle(page);
};
/** The first row that is in view, by the text of its first cell. */
const firstRowInView = (page) =>
  page.evaluate((grid) => {
    const container = document.querySelector(grid);
    const top = container.querySelector('[role="row"]').getBoundingClientRect().bottom;
    const cells = container.querySelectorAll('[role="row"] > [role="gridcell"]:first-child');
    const inView = [...cells]
      .map((cell) => ({ text: cell.textContent.trim(), y: cell.getBoundingClientRect().top }))
      .filter(({ y }) => y >= top - 1)
      .toSorted((a, b) => a.y - b.y);
    return inView[0]?.text;
  }, GRID);
const activeRow = (page) =>
  page.evaluate(() => {
    const id = document.activeElement?.getAttribute('aria-activedescendant');
    const active = id ? document.getElementById(id) : document.activeElement;
    return active?.closest('[role="row"]')?.getAttribute('aria-rowindex') ?? null;
  });
const fieldState = (page) =>
  page.evaluate(() => {
    const input = document.querySelector('sb-declarative-form input');
    return `${/** @type {any} */ (input).value} ${input?.getAttribute('aria-invalid')}`;
  });
/** Types two characters, leaves the field so that it validates while typing, and comes back. */
const touchField = async (page) => {
  const input = page.locator('sb-declarative-form input');
  await input.pressSequentially('ab');
  await input.blur();
  await settle(page);
  await input.focus();
};
const dialogOpen = (page) =>
  page.evaluate(() => /** @type {any} */ (document.querySelector('sb-dialog dialog')).open);

const COMPONENT_OPERATIONS = {
  tableScrollByRow: {
    setup: scrollToMiddle,
    act: (page) => scrollBy(page, 32),
    state: firstRowInView,
    expected: '1001:0',
  },
  tableScrollByPage: {
    setup: scrollToMiddle,
    act: (page) => scrollBy(page, 20 * 32),
    state: firstRowInView,
    expected: '1020:0',
  },
  wideTableScrollByRow: {
    setup: scrollWideToMiddle,
    act: (page) => scrollBy(page, 32),
    state: firstRowInView,
    // Two columns are rendered before the first in view.
    expected: '1001:18',
  },
  wideTableScrollByColumn: {
    setup: scrollWideToMiddle,
    act: (page) => scrollSideways(page, 120),
    state: firstRowInView,
    expected: '1000:19',
  },
  tableMoveCursorDown: {
    setup: async (page) => {
      await page.locator(GRID).focus();
      await page.keyboard.press('ArrowDown');
    },
    act: (page) => page.keyboard.press('ArrowDown'),
    state: activeRow,
    // The header is row 1.
    expected: '4',
  },
  formTypeCharacter: {
    setup: touchField,
    act: (page) => page.keyboard.type('c'),
    state: fieldState,
    expected: 'abc false',
  },
  dialogOpen: {
    setup: async () => {},
    act: (page) => press(page, '#open'),
    state: dialogOpen,
    expected: true,
  },
  dialogClose: {
    setup: (page) => press(page, '#open'),
    act: (page) => press(page, '[data-dialog-close]'),
    state: dialogOpen,
    expected: false,
  },
};

const WATCHED_OPERATIONS = {
  watchedUpdate: benchmarkOperation([], '#update', 1000),
  watchedSelect: benchmarkOperation(
    [row(5, 'td:nth-of-type(2) > a')],
    row(2, 'td:nth-of-type(2) > a'),
    1000
  ),
};

const EMPTY_PAGE =
  '<!doctype html><meta charset="utf-8"><main></main><script type="module" src="/src/main.ts"></script>';

/**
 * The three pages. `meters` are the page globals counted in the production build, under the key each
 * one's counts take (`null`: its counts are spread into the operation's).
 */
const PAGES = [
  {
    html: () => readFileSync(join(BENCHMARKS_DIR, 'statebloom/index.html'), 'utf8'),
    ready: '#run',
    entry: ENTRY,
    instrumented: INSTRUMENTED,
    meters: { dom: 'domCounts' },
    operations: BENCHMARK_OPERATIONS,
  },
  {
    html: () => EMPTY_PAGE,
    ready: GRID,
    entry: COMPONENTS,
    instrumented: COMPONENTS_INSTRUMENTED,
    meters: { dom: 'domCounts', work: 'workCounts' },
    operations: COMPONENT_OPERATIONS,
  },
  {
    html: () => EMPTY_PAGE,
    ready: '#update',
    entry: WATCHED,
    instrumented: WATCHED_INSTRUMENTED,
    meters: { dom: 'domCounts' },
    operations: WATCHED_OPERATIONS,
  },
];

/** Gives `importer` the module `contents` where it imports `specifier`; the module may import it. */
const replaceImport = (specifier, importer, contents) => ({
  name: 'planted',
  setup(build) {
    const filter = new RegExp(`^${specifier}$`);
    build.onResolve({ filter }, (args) =>
      args.importer === importer ? { path: specifier, namespace: 'planted' } : undefined
    );
    build.onLoad({ filter, namespace: 'planted' }, () => ({
      contents,
      resolveDir: BENCHMARKS_DIR,
    }));
  },
});

/** Replaces `keyedRepeat` by a list matched by position. */
const unkeyed = replaceImport(
  '@statebloom/view',
  ENTRY,
  `
    export * from '@statebloom/view';
    export const keyedRepeat = (items, _key, row) => Array.from(items, row);
  `
);

/** Counts the item templates that the `keyedRepeat` of the page `entry` evaluates. */
const countItems = (entry) =>
  replaceImport(
    '@statebloom/view',
    entry,
    `
    import { keyedRepeat as repeat } from '@statebloom/view';
    export * from '@statebloom/view';
    globalThis.itemTemplates = 0;
    export const keyedRepeat = (items, key, row) =>
      repeat(items, key, (...args) => {
        globalThis.itemTemplates += 1;
        return row(...args);
      });
  `
  );

/** Makes the grid drop its row hosts, and build new ones, whenever other rows come into view. */
const rebuiltPool = {
  name: 'planted',
  setup(build) {
    build.onLoad({ filter: /[\\/]view[\\/]dist[\\/]virtual-list-rows\.js$/ }, ({ path }) => {
      const source = readFileSync(path, 'utf8');
      const anchor = 'const grows = s.pool.length < end - start;';
      if (!source.includes(anchor)) throw new Error(`${path} no longer has "${anchor}"`);
      const drop = 'for (const { host } of s.pool.splice(0)) host.remove();';
      return { contents: source.replace(anchor, `${drop}\n    ${anchor}`) };
    });
  },
};

/** Makes a field ask for a second render after each one. */
const fieldTwice = replaceImport(
  '@statebloom/ui/input',
  COMPONENTS,
  `
    import { InputElement } from '@statebloom/ui/input';
    export * from '@statebloom/ui/input';
    const updated = InputElement.prototype.updated;
    const again = new WeakSet();
    InputElement.prototype.updated = function () {
      updated.call(this);
      if (again.delete(this)) return;
      again.add(this);
      this.requestUpdate();
    };
  `
);

/** Makes the page's render effect read whether a dialog is open. */
const dialogRendersPage = {
  name: 'planted',
  setup(build) {
    replaceImport(
      '@statebloom/view',
      COMPONENTS,
      `
        import { effect as run, signal } from '@statebloom/view';
        import { DialogElement } from '@statebloom/view/overlays';
        export * from '@statebloom/view';
        const opened = signal(0);
        const open = new WeakMap();
        const updated = DialogElement.prototype.updated;
        DialogElement.prototype.updated = function () {
          updated.call(this);
          if ((open.get(this) ?? false) === this.open) return;
          open.set(this, this.open);
          queueMicrotask(() => opened.set(opened.peek() + 1));
        };
        export const effect = (body) => run(() => (opened(), body()));
      `
    ).setup(build);
  },
};

/** Whether the planted `operation` counts more of what `read` picks than the real one. */
const counts = (operation, read) => (planted, real) =>
  read(planted[operation]) > read(real[operation]);

/**
 * The regressions every run plants, each in a bundle of the page at `page` in `PAGES`. `run` names
 * the operations measured again, and `shows` tells whether their counts show the regression.
 */
const PLANTED = [
  {
    what: 'an unkeyed list in place of keyedRepeat',
    page: 0,
    plugin: unkeyed,
    run: Object.keys(BENCHMARK_OPERATIONS),
    shows: (planted, real) =>
      Object.entries(planted).some(([name, { dom }]) => !isDeepStrictEqual(dom, real[name].dom)),
  },
  {
    what: 'a row pool that is rebuilt',
    page: 1,
    plugin: rebuiltPool,
    run: ['tableScrollByRow'],
    shows: counts('tableScrollByRow', ({ dom }) => dom.calls.create),
  },
  {
    what: 'a field that renders twice',
    page: 1,
    plugin: fieldTwice,
    run: ['formTypeCharacter'],
    shows: counts('formTypeCharacter', ({ renders }) => renders.field),
  },
  {
    what: 'a dialog that renders its page',
    page: 1,
    plugin: dialogRendersPage,
    run: ['dialogOpen'],
    shows: counts('dialogOpen', ({ renders }) => renders.page),
  },
];

/** Runs every operation of `target` in a fresh page and returns what the `meters` counted. */
async function countOperations(browser, target, script, meters) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.addInitScript({ path: join(BENCHMARKS_DIR, 'gate/page-probe.js') });
    const html = target.html();
    await page.route('**/*', (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
      if (pathname === '/src/main.ts') {
        return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(script) });
      }
      return route.fulfill({ contentType: 'text/css', body: '' });
    });
    const counts = {};
    for (const [name, { setup, act, state, expected }] of Object.entries(target.operations)) {
      await page.goto(`${ORIGIN}/`);
      await page.locator(target.ready).waitFor();
      await settle(page);
      await setup(page);
      await settle(page);
      await page.evaluate((globals) => {
        for (const global of globals) /** @type {any} */ (window)[global].reset();
      }, Object.values(meters));
      await act(page);
      await settle(page);
      const measured = await page.evaluate(
        (entries) =>
          entries.map(([key, global]) => [key, /** @type {any} */ (window)[global].read()]),
        Object.entries(meters)
      );
      const left = await state(page);
      if (left !== expected) {
        throw new Error(
          `${name} left ${JSON.stringify(left)} instead of ${JSON.stringify(expected)}`
        );
      }
      counts[name] = Object.assign(
        {},
        ...measured.map(([key, value]) => (key === 'work' ? value : { [key]: value }))
      );
    }
    if (errors.length > 0) throw new Error(`the page threw: ${errors.join('; ')}`);
    return counts;
  } finally {
    await page.close();
  }
}

/** The counts of every page; `production` and `development` hold one bundle for each page. */
async function countPages(browser, production, development) {
  const operations = {};
  for (const [index, target] of PAGES.entries()) {
    const counted = await countOperations(browser, target, production[index], target.meters);
    const signals = await countOperations(browser, target, development[index], {
      signals: 'signalCounts',
    });
    for (const name of Object.keys(target.operations)) {
      operations[name] = { ...counted[name], ...signals[name] };
    }
  }
  return operations;
}

/** The planted regressions that the counts `real` do not show. */
async function unnoticed(browser, real) {
  const blind = [];
  for (const { what, page, plugin, run, shows } of PLANTED) {
    const target = PAGES[page];
    const operations = Object.fromEntries(run.map((name) => [name, target.operations[name]]));
    const script = await bundleEntry(target.entry, { plugins: [plugin] });
    const planted = await countOperations(
      browser,
      { ...target, operations },
      script,
      target.meters
    );
    if (!shows(planted, real)) blind.push(what);
  }
  return blind;
}

/**
 * Builds the packages, counts, and checks that the counts repeat. `blind` names the planted
 * regressions with the same counts, which means the implementation already does that work or the
 * counters miss it.
 */
export async function measureCounts() {
  const built = spawnSync('pnpm', ['--filter', '@statebloom/ui...', 'run', 'build'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  if (built.status !== 0) throw new Error('building @statebloom/ui failed');
  const production = await Promise.all(PAGES.map(({ entry }) => bundleEntry(entry)));
  const development = await Promise.all(
    PAGES.map(({ entry, instrumented }) =>
      bundleEntry(instrumented, {
        ...DEVELOPMENT,
        plugins: entry === COMPONENTS ? [] : [countItems(entry)],
      })
    )
  );

  const browser = await chromium.launch();
  try {
    const bytes = gzipSize(production[0]);
    const counts = { bytes, operations: await countPages(browser, production, development) };
    for (let repeat = 2; repeat <= REPEATS; repeat += 1) {
      const operations = await countPages(browser, production, development);
      const differences = compareCounts(counts, { bytes, operations });
      if (differences.length > 0) {
        throw new Error(`run ${repeat} differs from run 1:\n  ${differences.join('\n  ')}`);
      }
    }
    return { counts, blind: await unnoticed(browser, counts.operations) };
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
    if (blind.length > 0) throw new Error(blindMessage(blind));
    console.log(
      `benchmark-counts: ${Object.keys(counts.operations).length} operations match the baseline in ${REPEATS} runs, ${counts.bytes} bytes gzip; ${PLANTED.length} planted regressions are rejected.`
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
