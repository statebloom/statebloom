// @vitest-environment node
//
// `pagination()` renders a `<ul>`/`<li>` list. The prebuilt `styles.css` is reset-free (no
// preflight), so the browser's default `list-item` markers would show unless the recipe removes
// them. jsdom does no layout or cascade with a stylesheet, so this runs in real browser engines
// against the shipped `styles.css`, in every rendering mode of the component.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type BrowserType } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const paginationPath = resolve(here, 'pagination.ts');
const viewPath = resolve(here, '../../view/dist/index.js');
const stylesPath = resolve(here, '../styles.css');

// Each host is one rendering mode: a wide container shows the numbered range, a narrow one shows
// the compact "Page N of M" item, and `pageCount: 0` / `1` take the edge paths.
const entry = `
import { pagination } from ${JSON.stringify(paginationPath)};
import { render } from ${JSON.stringify(viewPath)};
const modes = {
  wideRange: { page: 6, pageCount: 12 },
  wideFew: { page: 2, pageCount: 4 },
  narrowCompact: { page: 6, pageCount: 12 },
  zeroPages: { page: 1, pageCount: 0 },
  onePage: { page: 1, pageCount: 1 },
};
for (const [id, state] of Object.entries(modes)) {
  render(pagination(state), document.getElementById(id));
}
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>pagination list markers</title>
<link rel="stylesheet" href="/styles.css">
<body style="width: 900px">
<div id="wideRange" style="width: 900px"></div>
<div id="wideFew" style="width: 900px"></div>
<div id="narrowCompact" style="width: 200px"></div>
<div id="zeroPages" style="width: 900px"></div>
<div id="onePage" style="width: 900px"></div>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-pagination-markers-')), 'entry.ts');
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
let css: string;

beforeAll(async () => {
  code = await bundle();
  css = readFileSync(stylesPath, 'utf8');
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(code);
    } else if (req.url === '/styles.css') {
      res.setHeader('content-type', 'text/css');
      res.end(css);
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

describe.each(engines)('pagination list markers in %s', (_name, type) => {
  let browser: Browser | undefined;

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  it.each(['wideRange', 'wideFew', 'narrowCompact', 'zeroPages', 'onePage'])(
    'shows no list markers on the <ul> or any <li> in the %s mode',
    async (mode) => {
      const context = await browser!.newContext();
      const page = await context.newPage();
      try {
        const { port } = server.address() as AddressInfo;
        await page.goto(`http://127.0.0.1:${port}/`);
        await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
        const markers = await page.evaluate((id) => {
          const host = document.getElementById(id)!;
          const items = [...host.querySelectorAll('ul, li')];
          return items.map((el) => ({
            tag: el.tagName,
            style: getComputedStyle(el).listStyleType,
          }));
        }, mode);
        expect(markers.length).toBeGreaterThan(0);
        expect(markers.filter((m) => m.style !== 'none')).toEqual([]);
      } finally {
        await context.close().catch(() => undefined);
      }
    },
    scaled(60_000)
  );
});
