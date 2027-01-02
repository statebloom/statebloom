// @vitest-environment node
//
// `pagination()` keyboard focus observed in real browser engines. jsdom keeps focus on a button that
// the template removes or re-creates, and never drops it when a button becomes natively `disabled`,
// so only a real engine shows where focus lands after a page change. The template source is bundled
// by Vite and served from a loopback origin with a small fixture page; each fixture re-renders on
// `onPageChange` the way an application would. The links an author writes in `<sb-pagination>` are
// followed on a page of their own, with scripts and without.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const paginationPath = resolve(here, 'pagination.ts');
const viewPath = resolve(here, '../../view/dist/index.js');

const entry = `
import { pagination } from ${JSON.stringify(paginationPath)};
import { render } from ${JSON.stringify(viewPath)};
const fixtures = { few: { page: 2, pageCount: 4 }, middle: { page: 6, pageCount: 12 } };
const changes = [];
window.changes = changes;
for (const [id, state] of Object.entries(fixtures)) {
  const host = document.getElementById(id);
  const paint = () =>
    render(
      pagination({
        ...state,
        onPageChange: ({ page }) => {
          changes.push([id, page]);
          state.page = page;
          paint();
        },
      }),
      host
    );
  paint();
}
window.ready = true;
`;

// A wide body keeps the numbered range, not the compact "Page N of M" text, visible.
const css = `body { width: 900px; }`;

const fixture = `<!doctype html><meta charset="utf-8"><title>pagination fixture</title>
<link rel="stylesheet" href="/fixture.css">
<body>
<div id="few"></div><div id="middle"></div>
<script type="module" src="/bundle.js"></script>`;

const writtenEntry = `
import { definePagination } from ${JSON.stringify(paginationPath)};
definePagination();
`;

const written = `<!doctype html><meta charset="utf-8"><title>written links</title>
<link rel="stylesheet" href="/styles.css">
<body>
<sb-pagination><nav aria-label="Results pages"><ul>
<li><a rel="prev">Previous</a></li>
<li><a href="?page=1" aria-current="page">1</a></li>
<li><a href="?page=2">2</a></li>
<li><a href="?page=3">3</a></li>
<li><a rel="next" href="?page=2">Next</a></li>
</ul></nav></sb-pagination>
<script type="module" src="/written.js"></script>`;

async function bundle(source: string): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-pagination-')), 'entry.ts');
  writeFileSync(entryFile, source);
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: here,
    build: { write: false, target: 'esnext', minify: false, rollupOptions: { input: entryFile } },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
    'output' in r ? r.output : []
  );
  const chunk = outputs.find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  return chunk.code;
}

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

let server: PolicyPage;

beforeAll(async () => {
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': await bundle(entry),
    '/fixture.css': css,
    '/styles.css': readFileSync(resolve(here, '../styles.css')),
    '/written.html': written,
    '/written.js': await bundle(writtenEntry),
  });
}, scaled(60_000));

afterAll(() => server?.close());

describe.each(engines)('pagination focus in %s', (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext();
    page = await context.newPage();
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  }, scaled(60_000));

  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  /** The focused element's accessible name and aria-disabled/aria-current state. */
  const focused = (): Promise<{
    current: string | null;
    disabled: string | null;
    name: string | null;
  }> =>
    page.evaluate(() => {
      const el = document.activeElement;
      return {
        current: el?.getAttribute('aria-current') ?? null,
        disabled: el?.getAttribute('aria-disabled') ?? null,
        name: el?.getAttribute('aria-label') ?? null,
      };
    });
  const changes = (): Promise<unknown[]> =>
    page.evaluate(() => (globalThis as unknown as { changes: unknown[] }).changes);

  it('keeps focus on Next after it reaches the last page, and Enter there does nothing', async () => {
    await page.focus('#few [aria-label="Next page"]');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    expect(await focused()).toEqual({ current: null, disabled: 'true', name: 'Next page' });
    expect(await changes()).toEqual([
      ['few', 3],
      ['few', 4],
    ]);
    await page.keyboard.press('Enter');
    expect(await changes()).toHaveLength(2);
    // The focused control is still a tab stop: Shift+Tab moves back to the current page. With keyboard
    // navigation off, macOS WebKit's Tab passes over buttons unless Option is held.
    await page.keyboard.press(
      type === webkit && process.platform === 'darwin' ? 'Alt+Shift+Tab' : 'Shift+Tab'
    );
    expect((await focused()).name).toBe('Page 4');
  });

  it('keeps focus on Previous after it reaches the first page', async () => {
    await page.focus('#few [aria-label="Previous page"]');
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('Enter');
    expect(await focused()).toEqual({ current: null, disabled: 'true', name: 'Previous page' });
  });

  it('keeps focus on the chosen page number when the range shifts', async () => {
    await page.focus('#middle [aria-label="Page 7"]');
    await page.keyboard.press('Enter');
    // The range is now 1 … 6 7 8 … 12; before the fix focus sat on "Page 8".
    expect(await focused()).toEqual({ current: 'page', disabled: null, name: 'Page 7' });
    await page.keyboard.press('Enter');
    expect((await focused()).name).toBe('Page 7');
  });

  it.each([
    ['without JavaScript', false],
    ['with the element defined', true],
  ])('follows the links the author wrote %s, each page once', async (_state, javaScriptEnabled) => {
    const visit = await browser!.newContext({ javaScriptEnabled });
    const tab = await visit.newPage();
    await tab.goto(`${server.url}written.html`);
    if (javaScriptEnabled) await tab.locator('sb-pagination a[data-current]').waitFor();
    const pagination = tab.locator('sb-pagination');
    expect(await pagination.locator('a, button').allTextContents()).toEqual([
      'Previous',
      '1',
      '2',
      '3',
      'Next',
    ]);
    const opened = visit.waitForEvent('page');
    await tab.getByRole('link', { name: '3' }).click({ modifiers: ['ControlOrMeta'] });
    const other = await opened;
    await other.waitForURL('**/written.html?page=3');
    expect(new URL(tab.url()).search).toBe('');
    await tab.getByRole('link', { name: '2' }).click();
    await tab.waitForURL('**/written.html?page=2');
    await visit.close();
  });
});
