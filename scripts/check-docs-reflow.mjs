#!/usr/bin/env node
// Real-browser accessibility check of the built docs site (site/dist/): every HTML page is loaded in
// headless Chromium, with every <details> opened, and
//   - at 320px wide the page itself does not scroll sideways (WCAG 1.4.10): wide content wraps, or
//     scrolls inside its own box;
//   - at 320px and at 1280px, where the sidebar and page contents show, axe finds no
//     `target-size` (SC 2.5.8) or `scrollable-region-focusable` (SC 2.1.1) violation.
// The gallery under /gallery/ is left to check:gallery, and the frames that embed it are not loaded.
//
// Usage: pnpm check:docs-reflow   (after pnpm build:site, which writes site/dist/)
// Exit code: 0 pass, 1 check failures, 2 setup error (no site/dist/, or Chromium is not installed:
// `pnpm exec playwright install chromium`).
//
// Runs in CI (`.github/workflows/ci.yml`), job `docs-site`, after `build:site`.
import AxeBuilder from '@axe-core/playwright';
import { chromium } from '@playwright/test';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPool } from './lib/pool.mjs';
import { startStaticServer, stopStaticServer } from './lib/static-server.mjs';

const DIST_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'site/dist');
const NARROW = { width: 320, height: 640 };
const WIDE = { width: 1280, height: 800 };
const RULES = ['target-size', 'scrollable-region-focusable'];
/** How many pages are checked at once, each in a tab of its own. */
const TABS = Math.min(4, availableParallelism());

/** The URL paths of the built pages, the gallery's and Pagefind's files left out. */
async function pagePaths() {
  const paths = [];
  for (const entry of await readdir(DIST_DIR, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
    const file = relative(DIST_DIR, join(entry.parentPath, entry.name)).split(sep).join('/');
    if (file.startsWith('gallery/') || file.startsWith('pagefind/')) continue;
    paths.push(`/${file.replace(/(^|\/)index\.html$/, '$1')}`);
  }
  return paths.sort();
}

/** In the page: how far it scrolls sideways, and the outermost elements that stick out. */
function overflow() {
  const { documentElement: root, body } = globalThis.document;
  if (root.scrollWidth <= root.clientWidth) return null;
  const sticksOut = (element) => element.getBoundingClientRect().right > root.clientWidth + 0.5;
  // What overflows inside a box that scrolls or clips does not widen the page.
  const contained = (element) => {
    for (let box = element.parentElement; box && box !== body; box = box.parentElement)
      if (globalThis.getComputedStyle(box).overflowX !== 'visible') return true;
    return false;
  };
  const culprits = [...body.querySelectorAll('*')]
    .filter(
      (element) => sticksOut(element) && !sticksOut(element.parentElement) && !contained(element)
    )
    .slice(0, 3)
    .map((element) => `<${element.localName}> "${element.textContent.trim().slice(0, 60)}"`);
  return { width: root.scrollWidth, culprits };
}

async function axeFailures(page, width) {
  const { violations } = await new AxeBuilder({ page })
    .options({ iframes: false })
    .withRules(RULES)
    .analyze();
  return violations.flatMap((violation) =>
    violation.nodes.map((node) => `${width}px ${violation.id}: ${node.target.join(' ')}`)
  );
}

async function checkPage(page, url) {
  await page.setViewportSize(NARROW);
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => {
    for (const details of globalThis.document.querySelectorAll('details')) details.open = true;
  });
  const failures = [];
  const wide = await page.evaluate(overflow);
  if (wide)
    failures.push(
      `${NARROW.width}px: the page is ${wide.width}px wide: ${wide.culprits.join(', ')}`
    );
  failures.push(...(await axeFailures(page, NARROW.width)));
  await page.setViewportSize(WIDE);
  failures.push(...(await axeFailures(page, WIDE.width)));
  return failures;
}

async function main() {
  if (!existsSync(join(DIST_DIR, 'index.html'))) {
    console.error(
      'check:docs-reflow: site/dist/ does not exist. Build the site: pnpm run build:site'
    );
    process.exitCode = 2;
    return;
  }
  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    console.error(
      `check:docs-reflow: could not start chromium: ${error.message.split('\n')[0]}\n  Install it with: pnpm exec playwright install chromium`
    );
    process.exitCode = 2;
    return;
  }
  const server = await startStaticServer(DIST_DIR);
  let failed = 0;
  try {
    const baseUrl = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
    const context = await browser.newContext();
    await context.route('**/gallery/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>gallery</title>' })
    );
    const tabs = await Promise.all(Array.from({ length: TABS }, () => context.newPage()));
    const paths = await pagePaths();
    const found = await runPool(tabs, paths, (tab, path) => checkPage(tab, `${baseUrl}${path}`));
    for (const [index, failures] of found.entries()) {
      if (failures.length === 0) continue;
      failed += 1;
      for (const failure of failures) console.error(`FAIL ${paths[index]} ${failure}`);
    }
    console.log(
      failed > 0
        ? `check:docs-reflow FAILED on ${failed} of ${paths.length} pages`
        : `check:docs-reflow passed on ${paths.length} pages`
    );
  } finally {
    await browser.close();
    await stopStaticServer(server);
  }
  process.exitCode = failed > 0 ? 1 : 0;
}

await main();
