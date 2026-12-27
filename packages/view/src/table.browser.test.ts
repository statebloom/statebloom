// @vitest-environment node
//
// `createTable` keyboard model observed in real browser engines: the grid is ONE Tab stop however
// many columns are sortable, the header row is reached with the grid's own keys, and Enter/Space
// and a click both sort. jsdom has no Tab order and no real focus, so only an engine shows that
// Tab skips the headers. The table source is bundled by Vite and served from a loopback origin.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const tablePath = resolve(here, 'table.ts');

const entry = `
import { createTable } from ${JSON.stringify(tablePath)};
const rows = Array.from({ length: 20 }, (_, i) => ({ id: 't' + i, title: 'Task ' + i, owner: 'o' + (i % 3), status: 'todo' }));
window.sorts = [];
window.activations = [];
window.table = createTable({
  caption: 'Tasks',
  container: document.getElementById('grid'),
  rowHeight: 20,
  rowId: (r) => r.id,
  columns: [
    { key: 'title', header: 'Task', cell: (r) => r.title, sortable: true },
    { key: 'owner', header: 'Owner', cell: (r) => r.owner, sortable: true },
    { key: 'status', header: 'Status', cell: (r) => r.status, sortable: true },
  ],
  onSort: (key, direction) => window.sorts.push(key + ':' + direction),
  onActivate: (rank) => window.activations.push(rank),
});
window.table.apply({ type: 'reset', result: { rows, start: 0, count: rows.length } });
window.ready = true;
`;

// Text inputs around the grid: they are in the Tab order of every engine (WebKit on macOS skips
// buttons by default).
const fixture = `<!doctype html><meta charset="utf-8"><title>table keyboard fixture</title>
<input id="before" aria-label="before">
<div id="grid" style="height: 200px"></div>
<input id="after" aria-label="after">
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-table-'));
  try {
    const entryFile = join(dir, 'entry.ts');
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
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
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
}, 60_000);

afterAll(() => {
  server?.close();
});

describe.each(engines)('createTable keyboard in %s', (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext();
    page = await context.newPage();
  }, scaled(60_000));

  beforeEach(async () => {
    const { port } = server.address() as AddressInfo;
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  }, scaled(30_000));

  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  const activeId = (): Promise<string> => page.evaluate(() => document.activeElement?.id ?? '');
  const sorts = (): Promise<string[]> =>
    page.evaluate(() => (globalThis as unknown as { sorts: string[] }).sorts);
  const ariaSorts = (): Promise<(string | null)[]> =>
    page.evaluate(() =>
      [...document.querySelectorAll('[role="columnheader"]')].map((c) =>
        c.getAttribute('aria-sort')
      )
    );
  /** The text of the element `aria-activedescendant` names on the grid. */
  const named = (): Promise<string> =>
    page.evaluate(() => {
      const id = document.getElementById('grid')?.getAttribute('aria-activedescendant');
      return (id ? document.getElementById(id)?.textContent : '')?.trim() ?? '';
    });

  /** The `data-rowindex` of the row `aria-activedescendant` names, or '' when it names no row. */
  const namedRow = (): Promise<string> =>
    page.evaluate(() => {
      const id = document.getElementById('grid')?.getAttribute('aria-activedescendant');
      return (id ? document.getElementById(id)?.dataset.rowindex : '') ?? '';
    });

  it('is one Tab stop with three sortable headers, in both directions', async () => {
    const stops = await page.evaluate(
      () => document.querySelectorAll('#grid [tabindex]:not([tabindex="-1"])').length
    );
    expect(stops).toBe(0);
    await page.focus('#before');
    await page.keyboard.press('Tab');
    expect(await activeId()).toBe('grid');
    await page.keyboard.press('Tab');
    expect(await activeId()).toBe('after');
    await page.keyboard.press('Shift+Tab');
    expect(await activeId()).toBe('grid');
    await page.keyboard.press('Shift+Tab');
    expect(await activeId()).toBe('before');
  });

  it('reaches every header with the arrow keys and sorts each with Enter or Space', async () => {
    await page.focus('#grid');
    await page.keyboard.press('ArrowUp');
    expect(await named()).toBe('Task');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    expect(await named()).toBe('Owner');
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    expect(await named()).toBe('Status');
    await page.keyboard.press('Enter');
    expect(await sorts()).toEqual(['title:ascending', 'owner:ascending', 'status:ascending']);
    expect(await ariaSorts()).toEqual(['none', 'none', 'ascending']);
    expect(await activeId()).toBe('grid');
  });

  it('ArrowDown returns to the rows, and Tab from a header leaves the grid in one press', async () => {
    await page.focus('#grid');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowDown');
    expect(await namedRow()).toBe('0');
    await page.keyboard.press('ArrowDown');
    const rank = await page.evaluate(
      () =>
        (globalThis as unknown as { table: { list: { selectedRank: number } } }).table.list
          .selectedRank
    );
    expect(rank).toBe(1);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    expect(await named()).toBe('Task');
    await page.keyboard.press('Tab');
    expect(await activeId()).toBe('after');
  });

  const activations = (target: Page = page): Promise<number[]> =>
    target.evaluate(() => (globalThis as unknown as { activations: number[] }).activations);

  it('a click() on a row activates it once, and on a header only sorts', async () => {
    await page.locator('[data-rowindex="3"]').evaluate((row: HTMLElement) => row.click());
    expect(await activations()).toEqual([3]);
    expect(await activeId()).not.toBe('grid');
    await page
      .locator('[role="columnheader"][aria-colindex="2"]')
      .evaluate((header: HTMLElement) => header.click());
    expect(await activations()).toEqual([3]);
  });

  it('a mouse click on a row activates it once', async () => {
    await page.click('[data-rowindex="2"]');
    expect(await activations()).toEqual([2]);
  });

  it('a touch tap on a row activates it once', async () => {
    const touch = await browser!.newContext({ hasTouch: true });
    try {
      const touchPage = await touch.newPage();
      await touchPage.goto(page.url());
      await touchPage.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
      // The click the engine sends after the tap has arrived once this resolves.
      const clicked = touchPage.evaluate(
        () =>
          new Promise<number>((done) =>
            document.addEventListener('click', (e) => done(e.detail), { once: true })
          )
      );
      await touchPage.tap('[data-rowindex="4"]');
      expect(await clicked).toBeGreaterThan(0);
      expect(await activations(touchPage)).toEqual([4]);
    } finally {
      await touch.close();
    }
  });

  it('a click on a header sorts it', async () => {
    await page.click('[role="columnheader"][aria-colindex="2"]');
    expect(await sorts()).toEqual(['owner:ascending']);
    expect(await ariaSorts()).toEqual(['none', 'ascending', 'none']);
    // The grid has focus and the clicked header is its focused one: Right continues from there.
    expect(await activeId()).toBe('grid');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    expect(await sorts()).toEqual(['owner:ascending', 'status:ascending']);
  });
});
