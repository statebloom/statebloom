#!/usr/bin/env node
// Real-browser check of the docs site's search (site/src/components/Search.astro, the Pagefind index
// in site/dist/pagefind/). It serves site/dist/ from a local server, with the Content-Security-Policy
// that site/dist/_headers sends on `/*`, and in headless Chromium proves that
//   - every page tried (the home page, a guide, a generated API page, the 404 page) has a search box
//     with an accessible name in its header;
//   - the box is reached from the keyboard: Tab from the top of a page lands on it within a few
//     presses, and typing a query lists results;
//   - the queries `SB201`, `keyedRepeat` and `createLocalStore` each list the page that documents
//     them among the first `TOP_RESULTS` results (see QUERIES);
//   - a guide ranks above the generated API pages: for `defineView` the first result is not under
//     /api/;
//   - ArrowDown moves from the field to the first result and on to the next, ArrowUp moves back to
//     the field, a result is a link, and Escape from a result empties the field, closes the list and
//     returns focus to the field;
//   - in Chromium, Firefox and WebKit, a mouse click on a result's title, and one on its excerpt
//     (the link covers the whole row), opens that result's page, and a click outside the search
//     closes the list and keeps the query. Safari does not focus a clicked link, so a list that
//     closes when the field loses focus would close there before the click landed;
//   - in the same engines, results or an error that arrive after Tab has left the search leave the list
//     closed until focus returns, and an arrow key with Shift, Alt, Ctrl or Meta is left to the browser;
//   - the page logs no console error and no page error, and nothing the policy would block (a
//     `'wasm-unsafe-eval'` missing from `script-src` shows up as a console error), and no request
//     fails.
// It writes nothing. The server and browser are closed on every exit path.
//
// Usage: pnpm check:docs-search   (after pnpm build:site, which writes site/dist/)
// Exit code: 0 pass, 1 check failures, 2 setup error (no site/dist/, or an engine is not installed:
// `pnpm exec playwright install chromium firefox webkit`).
//
// Runs in CI (`.github/workflows/ci.yml`): job `docs-site` after `build:site`, and job
// `macos-webkit-keyboard-off` against that build. Playwright's WebKit on Linux is the GTK/WPE port, which focuses
// a clicked link as Chromium does, so only the macOS run (the Cocoa port Safari uses) reproduces
// Safari for the click cases.
import { chromium, firefox, webkit } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { constants as osConstants } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer, stopStaticServer } from './lib/static-server.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = join(repoRoot, 'site/dist');

/** How many of the first results must include the expected page. */
const TOP_RESULTS = 5;
/** The search box's accessible name (the label in Search.astro). */
const BOX_NAME = 'Search the documentation';
/** How many Tab presses from the top of a page may precede the search box. */
const MAX_TABS = 6;
/** A query, and the page that documents what it names. */
const QUERIES = [
  { query: 'SB201', page: '/diagnostics/' },
  { query: 'keyedRepeat', page: '/templates/' },
  { query: 'createLocalStore', page: '/api/store/functions/local-store/' },
];
/** Pages whose header must carry the search box. */
const PAGES = ['/', '/getting-started/', '/api/view/', '/404.html'];
/** The engines the mouse-click and focus checks run in. */
const ENGINES = [chromium, firefox, webkit];
/** The query whose results the mouse-click checks click. */
const CLICK_QUERY = 'defineView';

class SetupError extends Error {}

/** The Content-Security-Policy under the `/*` block of a Cloudflare Pages `_headers` file. */
function wildcardPolicy(headersText) {
  let inBlock = false;
  for (const line of headersText.split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      inBlock = line.trim() === '/*';
      continue;
    }
    const colon = line.indexOf(':');
    if (inBlock && line.slice(0, colon).trim().toLowerCase() === 'content-security-policy') {
      return line.slice(colon + 1).trim();
    }
  }
  return undefined;
}

/** In-page helpers, serialized by Playwright. */
const inPage = {
  activeHref: () => globalThis.document.activeElement?.getAttribute('href') ?? null,
  activeId: () => globalThis.document.activeElement?.id ?? '',
  resultHrefs: () =>
    [...globalThis.document.querySelectorAll('.search-results a')].map((link) =>
      link.getAttribute('href')
    ),
  panelHidden: () =>
    /** @type {HTMLElement | null} */ (globalThis.document.querySelector('.search-panel'))
      ?.hidden ?? true,
};

/** Press Tab from the top of `page` until the search box has focus; false when it never does. */
async function tabToBox(page) {
  for (let presses = 0; presses < MAX_TABS; presses += 1) {
    await page.keyboard.press('Tab');
    if ((await page.evaluate(inPage.activeId)) === 'docs-search-input') return true;
  }
  return false;
}

/** Types `query` into the focused search box; the result links' hrefs, or null when none appear. */
async function typeQuery(page, query) {
  await page.keyboard.type(query);
  try {
    await page.waitForFunction(
      () => globalThis.document.querySelectorAll('.search-results a').length > 0,
      null,
      { timeout: 10_000 }
    );
  } catch {
    return null;
  }
  return page.evaluate(inPage.resultHrefs);
}

const noResults = (query) => `${query}: no result appeared within 10 s of typing it.`;

/** Clicks the middle of `locator`'s left edge with the mouse, as a reader's pointer would. */
async function mouseClick(page, locator) {
  const box = await locator.boundingBox();
  await page.mouse.click(box.x + 4, box.y + box.height / 2);
}

/** Mouse clicks on the results, in one engine; pushes a message per failure. */
async function checkClicks(browser, baseUrl, failures) {
  const engine = browser.browserType().name();
  const context = await browser.newContext();
  const page = await context.newPage();
  const fail = (message) => failures.push(`${engine}: ${message}`);
  const search = async () => {
    await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
    await page.getByRole('searchbox', { name: BOX_NAME }).click();
    return typeQuery(page, CLICK_QUERY);
  };
  // Clicking `target` in the result at `index` must open that result's page.
  const opens = async (index, target, what) => {
    const hrefs = await search();
    if (hrefs === null) {
      fail(noResults(CLICK_QUERY));
      return;
    }
    const href = hrefs[Math.min(index, hrefs.length - 1)];
    const row = page.locator('.search-results li').nth(hrefs.indexOf(href));
    await mouseClick(page, row.locator(target));
    try {
      await page.waitForURL((url) => url.pathname === href, { timeout: 5000 });
      console.log(`ok   ${engine}: a click on a result's ${what} opens ${href}`);
    } catch {
      fail(`a click on the ${what} of the result ${href} left the page at ${page.url()}.`);
    }
  };

  await opens(0, 'a', 'title');
  await opens(1, '.result-excerpt', 'excerpt');

  if ((await search()) !== null) {
    await page.mouse.click(4, (page.viewportSize()?.height ?? 600) - 4);
    const state = await page.evaluate(() => ({
      value: /** @type {any} */ (globalThis.document.querySelector('#docs-search-input')).value,
      hidden: /** @type {any} */ (globalThis.document.querySelector('.search-panel')).hidden,
    }));
    if (state.value !== CLICK_QUERY || !state.hidden)
      fail(
        `a click outside the search left ${JSON.stringify(state)}; expected the query kept and no list.`
      );
    else console.log(`ok   ${engine}: a click outside closes the list and keeps the query`);
  } else fail(noResults(CLICK_QUERY));

  await context.close();
}

/** Late answers and modified arrow keys, in one engine; pushes a message per failure. */
async function checkFocus(browser, baseUrl, failures) {
  const engine = browser.browserType().name();
  const context = await browser.newContext();
  const fail = (message) => failures.push(`${engine}: ${message}`);

  // The index is held back until focus has left, so the answer is late on any machine.
  for (const answer of ['results', 'error']) {
    const page = await context.newPage();
    /** @type {PromiseWithResolvers<void>} */
    const { promise: released, resolve: release } = Promise.withResolvers();
    await page.route('**/pagefind/pagefind.js', async (route) => {
      await released;
      await (answer === 'results' ? route.continue() : route.abort());
    });
    await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
    await page.getByRole('searchbox', { name: BOX_NAME }).click();
    await page.keyboard.type('signal');
    // On macOS, WebKit's Tab skips links unless Option is held.
    const isMacWebkit = engine === 'webkit' && process.platform === 'darwin';
    await page.keyboard.press(isMacWebkit ? 'Alt+Tab' : 'Tab');
    const hasLeft = await page.evaluate(
      () => !globalThis.document.activeElement?.closest('.search-form')
    );
    release();
    const isShown = () =>
      globalThis.document.querySelector('#docs-search-status')?.textContent !== '';
    await page.waitForFunction(isShown, null, { timeout: 10_000 });
    if (!hasLeft) fail('Tab from the search box did not leave the search.');
    else if (!(await page.evaluate(inPage.panelHidden)))
      fail(`a late answer (${answer}) opened the list after Tab had left the search.`);
    else {
      await page.getByRole('searchbox', { name: BOX_NAME }).focus();
      if (await page.evaluate(inPage.panelHidden))
        fail(`a late answer (${answer}) is not shown when focus returns to the search box.`);
      else console.log(`ok   ${engine}: a late answer (${answer}) waits for focus to return`);
    }
    await page.close();
  }

  const page = await context.newPage();
  await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
  await page.getByRole('searchbox', { name: BOX_NAME }).click();
  const hrefs = await typeQuery(page, 'signal');
  if (hrefs === null) fail(noResults('signal'));
  else {
    await page.evaluate(() => {
      globalThis.taken = [];
      globalThis.addEventListener('keydown', (event) => {
        if (event.defaultPrevented) globalThis.taken.push(event.key);
      });
    });
    const focused = () =>
      page.evaluate(() => {
        const activeElement = /** @type {Element} */ (globalThis.document.activeElement);
        return activeElement.getAttribute('href') ?? activeElement.id;
      });
    const before = failures.length;
    for (const start of ['docs-search-input', hrefs[0]]) {
      if (start === hrefs[0]) await page.keyboard.press('ArrowDown');
      await page.evaluate(() => (globalThis.taken = []));
      for (const modifier of ['Shift', 'Alt', 'Control', 'Meta']) {
        for (const key of ['ArrowDown', 'ArrowUp']) {
          await page.keyboard.press(`${modifier}+${key}`);
          const now = await focused();
          const taken = await page.evaluate(() => globalThis.taken.length > 0);
          if (now === start && !taken) continue;
          fail(`${modifier}+${key} on ${start} was taken from the browser; focus is on ${now}.`);
          await page.locator(`[id="${start}"], a[href="${start}"]`).first().focus();
          await page.evaluate(() => (globalThis.taken = []));
        }
      }
    }
    if (failures.length === before)
      console.log(`ok   ${engine}: an arrow key with a modifier is left to the browser`);
  }
  await context.close();
}

/** Launches `engine`; a SetupError naming the install command when it is not installed. */
async function launch(engine) {
  try {
    return await engine.launch();
  } catch (error) {
    throw new SetupError(
      `could not start ${engine.name()}: ${error instanceof Error ? error.message.split('\n')[0] : error}\n  Install it with: pnpm exec playwright install ${engine.name()}`
    );
  }
}

/** One page's checks; pushes a message per failure. */
async function checkPages(browser, baseUrl, policy, failures) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const problems = [];
  const origin = new URL(baseUrl).origin;
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
  });
  // A request the page's own navigation cancelled (the next `goto` while the index loads) is not a
  // failure of the site.
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText;
    if (reason !== 'net::ERR_ABORTED')
      problems.push(`request failed: ${request.url()} (${reason})`);
  });
  page.on('response', (response) => {
    if (
      response.status() >= 400 &&
      response.url().startsWith(origin) &&
      !response.url().endsWith('/404.html')
    )
      problems.push(`HTTP ${response.status()}: ${response.url()}`);
  });
  const fail = (message) => failures.push(message);

  for (const path of PAGES) {
    await page.goto(`${baseUrl}${path}`, { waitUntil: 'load' });
    const box = page.getByRole('searchbox', { name: BOX_NAME });
    if (!(await box.isVisible())) fail(`${path}: no visible search box named "${BOX_NAME}".`);
  }

  await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
  if (!(await tabToBox(page))) {
    fail(`/: Tab did not reach the search box within ${MAX_TABS} presses.`);
  }

  for (const { query, page: expected } of QUERIES) {
    await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
    if (!(await tabToBox(page))) continue;
    const hrefs = await typeQuery(page, query);
    if (hrefs === null) {
      fail(noResults(query));
      continue;
    }
    const first = hrefs.slice(0, TOP_RESULTS);
    if (!first.includes(expected))
      fail(
        `${query}: the first ${TOP_RESULTS} results are ${JSON.stringify(first)}; none is ${expected}.`
      );
    else
      console.log(
        `ok   ${query}: ${expected} is result ${first.indexOf(expected) + 1} of ${hrefs.length}`
      );
  }

  // Guides above the API pages.
  await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
  if (await tabToBox(page)) {
    const hrefs = await typeQuery(page, 'defineView');
    if (hrefs === null) {
      fail(noResults('defineView'));
      for (const problem of problems) fail(problem);
      await context.close();
      return;
    }
    if (hrefs[0]?.startsWith('/api/'))
      fail(
        `defineView: the first result is the API page ${hrefs[0]}; a guide should rank first (${JSON.stringify(hrefs)}).`
      );
    else console.log(`ok   defineView: the first result is ${hrefs[0]}, not an API page`);

    // Arrow keys and Escape, on the same list.
    await page.keyboard.press('ArrowDown');
    if ((await page.evaluate(inPage.activeHref)) !== hrefs[0])
      fail('ArrowDown from the search box did not focus the first result.');
    await page.keyboard.press('ArrowDown');
    if (hrefs.length > 1 && (await page.evaluate(inPage.activeHref)) !== hrefs[1])
      fail('ArrowDown from the first result did not focus the second.');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    if ((await page.evaluate(inPage.activeId)) !== 'docs-search-input')
      fail('ArrowUp from the first result did not return to the search box.');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    const state = await page.evaluate(() => ({
      value: /** @type {any} */ (globalThis.document.querySelector('#docs-search-input')).value,
      focus: globalThis.document.activeElement?.id,
      hidden: /** @type {any} */ (globalThis.document.querySelector('.search-panel')).hidden,
    }));
    if (state.value !== '' || state.focus !== 'docs-search-input' || !state.hidden)
      fail(
        `Escape from a result left ${JSON.stringify(state)}; expected an empty field with focus, and no list.`
      );
    else
      console.log(
        'ok   keyboard: arrows move through the results, Escape clears and returns to the box'
      );
  }

  if (policy === undefined)
    console.log('note: dist/_headers sets no Content-Security-Policy; none applied.');
  for (const problem of problems) fail(problem);
  await context.close();
}

async function main() {
  if (!existsSync(join(DIST_DIR, 'pagefind/pagefind.js'))) {
    throw new SetupError(
      'site/dist/pagefind/pagefind.js does not exist. Build the site first: pnpm run build:site'
    );
  }
  const headersPath = join(DIST_DIR, '_headers');
  const policy = existsSync(headersPath)
    ? wildcardPolicy(readFileSync(headersPath, 'utf8'))
    : undefined;

  /** @type {import('node:http').Server | null} */
  let server = null;
  const browsers = [];
  const closeAll = async () => {
    await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
    if (server) await stopStaticServer(server);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      void closeAll().finally(() => process.exit(128 + osConstants.signals[signal]));
    });
  }

  const failures = [];
  try {
    server = await startStaticServer(DIST_DIR, policy);
    const baseUrl = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
    for (const engine of ENGINES) browsers.push(await launch(engine));
    await checkPages(browsers[0], baseUrl, policy, failures);
    for (const browser of browsers) {
      await checkClicks(browser, baseUrl, failures);
      await checkFocus(browser, baseUrl, failures);
    }
  } finally {
    await closeAll();
  }
  for (const failure of failures) console.error(`FAIL ${failure}`);
  console.log(failures.length > 0 ? 'check:docs-search FAILED' : 'check:docs-search passed');
  process.exitCode = failures.length > 0 ? 1 : 0;
}

main().catch((error) => {
  if (error instanceof SetupError) {
    console.error(`check:docs-search: ${error.message}`);
    process.exitCode = 2;
  } else {
    console.error('check:docs-search: unhandled error:', error);
    process.exitCode = 1;
  }
});
