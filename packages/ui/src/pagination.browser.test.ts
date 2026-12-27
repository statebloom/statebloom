// @vitest-environment node
//
// `pagination()` keyboard focus observed in real browser engines. jsdom keeps focus on a button that
// the template removes or re-creates, and never drops it when a button becomes natively `disabled`,
// so only a real engine shows where focus lands after a page change. The template source is bundled
// by Vite and served from a loopback origin with a small fixture page; each fixture re-renders on
// `onPageChange` the way an application would.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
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
const fixture = `<!doctype html><meta charset="utf-8"><title>pagination fixture</title>
<body style="width: 900px">
<div id="few"></div><div id="middle"></div>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-pagination-')), 'entry.ts');
  writeFileSync(entryFile, entry);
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

let server: Server;
let code: string;

beforeAll(async () => {
  code = await bundle();
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(code);
    } else {
      res.setHeader('content-type', 'text/html');
      res.end(fixture);
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
}, scaled(60_000));

afterAll(() => {
  server?.close();
});

describe.each(engines)('pagination focus in %s', (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext();
    page = await context.newPage();
    const { port } = server.address() as AddressInfo;
    await page.goto(`http://127.0.0.1:${port}/`);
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
    // The focused control is still a tab stop: Shift+Tab moves back to the current page.
    await page.keyboard.press('Shift+Tab');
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
});
