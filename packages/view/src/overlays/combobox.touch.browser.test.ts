// @vitest-environment node
//
// `<sb-combobox>` under touch input, in a real engine with a touch screen: Browser Mode cannot tap.
// A tap moves focus through the compatibility mouse events it sends, which only a real engine does.
// The combobox source is bundled by Vite and served with the ui stylesheet from a loopback origin.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const stylesheet = readFileSync(resolve(here, '../../../ui/styles.css'), 'utf8');

const entry = `
import { defineCombobox } from ${JSON.stringify(resolve(here, 'combobox.ts'))};
defineCombobox();
Object.assign(document.getElementById('combo'), {
  label: 'City',
  options: ['Amsterdam', 'Berlin', 'Madrid'].map((label) => ({ label, value: label })),
  value: 'Berlin',
});
document.body.dataset.ready = 'true';
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>combobox touch fixture</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/styles.css">
<div style="width:200px"><sb-combobox id="combo"></sb-combobox></div>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-combobox-touch-')), 'entry.ts');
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

let server: Server;
let browser: Browser | undefined;
let page: Page;

beforeAll(async () => {
  const code = await bundle();
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(code);
    } else if (req.url === '/styles.css') {
      res.setHeader('content-type', 'text/css');
      res.end(stylesheet);
    } else {
      res.setHeader('content-type', 'text/html');
      res.end(fixture);
    }
  });
  const listening = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', listening.resolve);
  await listening.promise;
  browser = await chromium.launch();
  const context = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 400, height: 700 },
  });
  page = await context.newPage();
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
}, scaled(60_000));

afterAll(async () => {
  await browser?.close().catch(() => undefined);
  server?.close();
}, scaled(30_000));

const state = (): Promise<{ expanded: string | null; focused: boolean }> =>
  page.locator('[data-combobox-input]').evaluate((input) => ({
    expanded: input.getAttribute('aria-expanded'),
    focused: input === document.activeElement,
  }));

describe('combobox under touch input', () => {
  it('opens from a tap on the field, and the button closes and reopens it', async () => {
    await page.locator('[data-combobox-input]').tap();
    expect(await state()).toEqual({ expanded: 'true', focused: true });
    expect(await page.locator('[role="option"]').count()).toBe(3);
    await page.locator('[data-combobox-toggle]').tap();
    expect(await state()).toEqual({ expanded: 'false', focused: true });
    await page.locator('[data-combobox-toggle]').tap();
    expect(await state()).toEqual({ expanded: 'true', focused: true });
    await page.locator('[role="option"]').filter({ hasText: 'Madrid' }).tap();
    expect(await state()).toEqual({ expanded: 'false', focused: true });
    expect(await page.locator('[data-combobox-input]').inputValue()).toBe('Madrid');
  });

  it('keeps the button at the end of the field and at least 24px in size', async () => {
    const input = (await page.locator('[data-combobox-input]').boundingBox())!;
    const toggle = (await page.locator('[data-combobox-toggle]').boundingBox())!;
    expect(toggle.width).toBeGreaterThanOrEqual(24);
    expect(toggle.height).toBeGreaterThanOrEqual(24);
    expect(toggle.x + toggle.width).toBeCloseTo(input.x + input.width, 0);
    expect(input.width).toBeCloseTo(200, 0);
    expect(toggle.y).toBeCloseTo(input.y, 0);
  });
});
