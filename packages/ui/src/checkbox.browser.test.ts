// @vitest-environment node
//
// `<sb-checkbox>` keyboard behaviour observed in real browser engines. jsdom never synthesises the
// `click` a native button fires on Enter, so only a real engine shows whether Enter toggles. The
// checkbox source is bundled by Vite and served from a loopback origin with a small fixture page.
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
const checkboxPath = resolve(here, 'checkbox.ts');

const entry = `
import { defineCheckbox } from ${JSON.stringify(checkboxPath)};
defineCheckbox();
const mountAll = () => {
  const changes = { plain: 0, card: 0 };
  window.changes = changes;
  window.submits = 0;
  const form = document.getElementById('form');
  form.addEventListener('submit', (e) => { e.preventDefault(); window.submits += 1; });
  for (const id of ['plain', 'card']) {
    const el = document.getElementById(id);
    Object.assign(el, { label: id, name: id, layout: id === 'card' ? 'card' : 'inline' });
    el.addEventListener('change', () => { changes[id] += 1; });
  }
  window.ready = true;
};
mountAll();
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>checkbox fixture</title>
<form id="form"><sb-checkbox id="plain"></sb-checkbox><sb-checkbox id="card"></sb-checkbox></form>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-checkbox-')), 'entry.ts');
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
}, 60_000);

afterAll(() => {
  server?.close();
});

const checked = (page: Page, id: string): Promise<string | null> =>
  page.getAttribute(`#${id} [role=checkbox]`, 'aria-checked');

describe.each(engines)('sb-checkbox keyboard in %s', (_name, type) => {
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
    await page.waitForSelector('#card [role=checkbox]');
  }, scaled(60_000));

  // Close the page, then the context, then the browser, each independent of the others so a
  // browser that failed to launch (or a close that throws) cannot leave the process running.
  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  const counters = (): Promise<{ card: number; plain: number; submits: number }> =>
    page.evaluate(() => {
      const g = globalThis as unknown as {
        changes: { card: number; plain: number };
        submits: number;
      };
      return { submits: g.submits, ...g.changes };
    });

  it('Enter does not toggle the plain checkbox', async () => {
    await page.focus('#plain [role=checkbox]');
    await page.keyboard.press('Enter');
    expect(await checked(page, 'plain')).toBe('false');
    expect((await counters()).plain).toBe(0);
  });

  it('Enter does not toggle the card-variant checkbox', async () => {
    await page.focus('#card [role=checkbox]');
    await page.keyboard.press('Enter');
    expect(await checked(page, 'card')).toBe('false');
    expect((await counters()).card).toBe(0);
  });

  it('Enter inside a form submits it', async () => {
    const before = (await counters()).submits;
    await page.focus('#plain [role=checkbox]');
    await page.keyboard.press('Enter');
    expect((await counters()).submits).toBe(before + 1);
  });

  it('holding Space toggles once', async () => {
    const start = await checked(page, 'plain');
    const before = (await counters()).plain;
    await page.focus('#plain [role=checkbox]');
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    expect(await checked(page, 'plain')).not.toBe(start);
    expect((await counters()).plain).toBe(before + 1);
    // Releasing and pressing again is a new press.
    await page.keyboard.press('Space');
    expect(await checked(page, 'plain')).toBe(start);
    expect((await counters()).plain).toBe(before + 2);
  });

  it('Space still toggles exactly once', async () => {
    const start = await checked(page, 'plain');
    const before = (await counters()).plain;
    await page.focus('#plain [role=checkbox]');
    await page.keyboard.press(' ');
    expect(await checked(page, 'plain')).not.toBe(start);
    expect((await counters()).plain).toBe(before + 1);
    await page.keyboard.press(' ');
    expect(await checked(page, 'plain')).toBe(start);
    expect((await counters()).plain).toBe(before + 2);
  });
});
