// @vitest-environment node
//
// The handle `<sb-reorder-list>` adds, with the checked-in stylesheet, in three engines: it is at the middle
// of its item also when the item is taller than the handle, as a row with a minimum height or an image is.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type BrowserType } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const element = JSON.stringify(resolve(here, '../../view/dist/reorder-list.js'));

const fixture = `<!doctype html><meta charset="utf-8"><title>reorder layout fixture</title>
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/fixture.css">
<body>
<sb-reorder-list><ol aria-label="Steps">
  <li data-reorder-list-item="write">Write</li>
  <li data-reorder-list-item="draw">Draw</li>
</ol></sb-reorder-list>
<script type="module" src="/bundle.js"></script>`;

let server: PolicyPage;

beforeAll(async () => {
  const entry = join(mkdtempSync(join(tmpdir(), 'sb-reorder-')), 'entry.ts');
  writeFileSync(entry, `import { defineReorderList } from ${element};\ndefineReorderList();`);
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: here,
    build: { write: false, target: 'esnext', minify: false, rollupOptions: { input: entry } },
  });
  const chunk = (Array.isArray(result) ? result : [result])
    .flatMap((r) => ('output' in r ? r.output : []))
    .find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': chunk.code,
    '/styles.css': readFileSync(resolve(here, '../styles.css'), 'utf8'),
    '/fixture.css': 'li { height: 96px; }',
  });
}, scaled(60_000));

afterAll(() => server?.close());

describe.each([
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
] as readonly (readonly [string, BrowserType])[])('the added handle in %s', (_name, type) => {
  it(
    'is at the middle of a tall item',
    async () => {
      const browser = await type.launch();
      try {
        const page = await browser.newPage();
        await page.goto(server.url);
        const item = page.locator('[data-reorder-list-item="write"]');
        const itemBox = (await item.boundingBox())!;
        const handle = (await item.locator('[data-reorder-list-handle]').boundingBox())!;
        expect(handle.y + handle.height / 2).toBeCloseTo(itemBox.y + itemBox.height / 2, 0);
      } finally {
        await browser.close();
      }
    },
    scaled(60_000)
  );
});
