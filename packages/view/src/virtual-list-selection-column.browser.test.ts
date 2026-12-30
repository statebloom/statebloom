// @vitest-environment node
//
// The checkbox column by touch, in real engines: a tap on a cell of it ticks its row and opens nothing,
// and a tap that opens a row leaves the ticks. The source is bundled by Vite and served from a loopback
// origin.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type BrowserType, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

const entry = `
import { defineTable } from ${JSON.stringify(resolve(here, 'table-element.ts'))};
defineTable();
const table = document.querySelector('sb-table');
window.opened = [];
table.columns = [{ key: 'title', header: 'Task', cell: (row) => row.title }];
table.rowId = (row) => row.id;
table.rowLabel = (row) => row.title;
table.rows = Array.from({ length: 20 }, (_, i) => ({ id: 't' + i, title: 'Task ' + i }));
table.addEventListener('row-activate', (event) => window.opened.push(event.detail.rank));
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>selection column fixture</title>
<link rel="stylesheet" href="/fixture.css">
<sb-table caption="Tasks" row-height="36" multiselectable selection-column></sb-table>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-selection-column-'));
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

/** The ranks that `aria-selected` marks and those with a ticked box, the ids, and the header's box. */
const state = (page: Page) =>
  page.evaluate(() => {
    const table = document.querySelector('sb-table') as HTMLElement & { selection?: unknown };
    const ranks = (selector: string): number[] =>
      [...table.querySelectorAll(selector)]
        .map((el) => Number(el.closest<HTMLElement>('[data-rowindex]')!.dataset.rowindex))
        .toSorted((a, b) => a - b);
    const header = table.querySelector<HTMLInputElement>('[role="columnheader"] input')!;
    return {
      header: header.indeterminate ? 'mixed' : header.checked,
      opened: (globalThis as unknown as { opened: number[] }).opened,
      selected: ranks('[aria-selected="true"]'),
      selection: table.selection,
      ticked: ranks('[data-rowindex] input:checked'),
    };
  });

let server: PolicyPage;

beforeAll(async () => {
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': await bundle(),
    '/fixture.css': 'sb-table { height: 252px }',
  });
}, 60_000);

afterAll(() => server?.close());

describe.each(engines)('the selection column by touch in %s', (_name, type) => {
  it(
    'ticks rows one after the other, and a row that opens leaves them',
    async () => {
      const browser = await type.launch();
      try {
        const context = await browser.newContext({ hasTouch: true });
        const page = await context.newPage();
        await page.goto(server.url);
        const cell = (rank: number) => page.locator(`[data-rowindex="${rank}"] > .sb-selection`);

        await cell(1).tap();
        await cell(3).tap({ position: { x: 3, y: 3 } }); // beside the box
        const two = { header: 'mixed', selected: [1, 3], selection: ['t1', 't3'], ticked: [1, 3] };
        await expect.poll(() => state(page)).toEqual({ ...two, opened: [] });

        await page.locator('[data-rowindex="4"] > .title').tap();
        await expect.poll(() => state(page)).toEqual({ ...two, opened: [4] });

        await page.locator('[role="columnheader"].sb-selection').tap();
        await expect
          .poll(() => state(page))
          .toMatchObject({ header: true, selection: { except: [] } });
        await cell(1).tap();
        await expect
          .poll(() => state(page))
          .toMatchObject({ header: 'mixed', opened: [4], selection: { except: ['t1'] } });
      } finally {
        await browser.close();
      }
    },
    scaled(60_000)
  );
});
