// @vitest-environment node
//
// `createVirtualList` focus handling observed in real browser engines: Tab out of the open inline
// editor, and Tab into the grid. Whether a `focus()` call made inside a `blur` handler wins over
// the browser's own pending focus move differs by engine, and happy-dom moves no focus on Tab at
// all, so only a real engine shows where focus ends up. The list source is bundled by Vite and
// served from a loopback origin with a small fixture page.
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

import { servePolicyPage, type PolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const virtualListPath = resolve(here, 'virtual-list.ts');

const entry = `
import { createVirtualList } from ${JSON.stringify(virtualListPath)};
const rows = Array.from({ length: 20 }, (_, i) => ({ id: 't' + i, title: 'Task ' + i, status: 'todo' }));
window.commits = [];
window.list = createVirtualList({
  container: document.getElementById('grid'),
  rowHeight: 20,
  rowId: (r) => r.id,
  columns: [
    { key: 'title', header: 'Title', cell: (r) => r.title },
    {
      key: 'status',
      header: 'Status',
      cell: (r) => r.status,
      edit: {
        value: (r) => r.status,
        options: [{ value: 'todo', label: 'To do' }, { value: 'done', label: 'Done' }],
      },
    },
  ],
  onEditCommit: (commit) => window.commits.push(commit.value),
});
window.list.apply({ kind: 'reset', result: { rows, start: 0, count: rows.length } });
window.ready = true;
`;

// Text inputs around the grid: they are in the Tab order of every engine (WebKit on macOS skips
// buttons by default).
const css = `#grid { height: 200px; }`;

const fixture = `<!doctype html><meta charset="utf-8"><title>virtual list focus fixture</title>
<link rel="stylesheet" href="/fixture.css">
<input id="before" aria-label="before">
<div id="grid" aria-label="Tasks"></div>
<input id="after" aria-label="after">
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-virtual-list-'));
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

let server: PolicyPage;

beforeAll(async () => {
  const code = await bundle();
  server = await servePolicyPage({ '/': fixture, '/bundle.js': code, '/fixture.css': css });
}, 60_000);

afterAll(() => server?.close());

describe.each(engines)('createVirtualList focus in %s', (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext();
    page = await context.newPage();
  }, scaled(60_000));

  beforeEach(async () => {
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  }, scaled(30_000));

  // Close the page, then the context, then the browser, each independent of the others so a
  // browser that failed to launch (or a close that throws) cannot leave the process running.
  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  const activeId = (): Promise<string> => page.evaluate(() => document.activeElement?.id ?? '');
  const editing = (): Promise<unknown> =>
    page.evaluate(() => (globalThis as unknown as { list: { editing: unknown } }).list.editing);
  const commits = (): Promise<unknown> =>
    page.evaluate(() => (globalThis as unknown as { commits: string[] }).commits);

  /** Focus the grid, open the status editor with F2 and pick "Done" without committing. */
  const openEditor = async (): Promise<void> => {
    await page.focus('#grid');
    await page.keyboard.press('F2');
    await page.waitForFunction(() => document.activeElement?.matches('select.cell-editor'));
    await page.evaluate(() => {
      const select = document.querySelector<HTMLSelectElement>('select.cell-editor');
      if (select) select.value = 'done';
    });
  };

  it('Tab into the grid names the cursor row before any arrow key', async () => {
    await page.focus('#before');
    await page.keyboard.press('Tab');
    expect(await activeId()).toBe('grid');
    const named = await page.evaluate(() => {
      const grid = document.getElementById('grid');
      const id = grid?.getAttribute('aria-activedescendant');
      return id ? document.getElementById(id)?.dataset.rowindex : undefined;
    });
    expect(named).toBe('0');
  });

  it('Tab out of the open editor commits and leaves focus on the next control', async () => {
    await openEditor();
    await page.keyboard.press('Tab');
    expect(await activeId()).toBe('after');
    expect(await commits()).toEqual(['done']);
    expect(await editing()).toBeNull();
  });

  it('a click on another control while editing commits and keeps focus there', async () => {
    await openEditor();
    await page.click('#before');
    expect(await activeId()).toBe('before');
    expect(await commits()).toEqual(['done']);
    expect(await editing()).toBeNull();
  });

  it('Enter in the editor commits and returns focus to the grid', async () => {
    await openEditor();
    await page.keyboard.press('Enter');
    expect(await activeId()).toBe('grid');
    expect(await commits()).toEqual(['done']);
  });
});
