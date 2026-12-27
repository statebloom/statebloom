// @vitest-environment node
//
// `required` on `sb-checkbox` and `sb-switch` in real browser engines: the host reports
// `valueMissing` through `ElementInternals`, so `form.checkValidity()` is false while the control is
// unchecked, a native submit is blocked and focuses the control, and checking it lets the submit
// through. jsdom has no `setValidity`, so only a real engine shows it.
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
const path = (file: string): string => JSON.stringify(resolve(here, file));

const entry = `
import { defineCheckbox } from ${path('checkbox.ts')};
import { defineSwitch } from ${path('switch.ts')};
defineCheckbox();
defineSwitch();
window.submits = 0;
const form = document.getElementById('form');
form.addEventListener('submit', (e) => { e.preventDefault(); window.submits += 1; });
const base = { checked: false, required: true };
Object.assign(document.getElementById('switch'), { label: 'Enable', name: 'enabled', required: true });
const set = (id, config) => {
  const el = document.getElementById(id);
  const apply = (checked) => {
    el.configuration = { ...config, checked, onChange: apply };
  };
  apply(config.checked);
};
set('box', { ...base, label: 'Accept terms', name: 'terms' });
set('optional', { checked: false, label: 'Newsletter', name: 'news' });
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>required fixture</title>
<form id="form">
  <sb-checkbox id="box"></sb-checkbox>
  <sb-switch id="switch"></sb-switch>
  <sb-checkbox id="optional"></sb-checkbox>
  <button id="send" type="submit">Send</button>
</form>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-required-')), 'entry.ts');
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

describe.each(engines)('required checkbox and switch in %s', (_name, type) => {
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
    await page.waitForSelector('#switch [role=switch]');
  }, scaled(60_000));

  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  const valid = (id: string): Promise<boolean> =>
    page.evaluate((target) => !document.getElementById(target)!.matches(':invalid'), id);
  const formValid = (): Promise<boolean> =>
    page.evaluate(() => (document.getElementById('form') as HTMLFormElement).checkValidity());
  const submits = (): Promise<number> =>
    page.evaluate(() => (globalThis as unknown as { submits: number }).submits);

  it('is :invalid while unchecked, and an optional one is valid', async () => {
    expect(await valid('box')).toBe(false);
    expect(await valid('switch')).toBe(false);
    expect(await valid('optional')).toBe(true);
    expect(await formValid()).toBe(false);
  });

  it('blocks a native submit and focuses the first missing control', async () => {
    const before = await submits();
    await page.click('#send');
    expect(await submits()).toBe(before);
    expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe(
      'checkbox'
    );
    expect(await page.evaluate(() => document.activeElement?.closest('sb-checkbox')?.id)).toBe(
      'box'
    );
  });

  it('becomes valid when checked, invalid again when unchecked', async () => {
    await page.click('#box [role=checkbox]');
    expect(await valid('box')).toBe(true);
    expect(await formValid()).toBe(false);
    await page.click('#box [role=checkbox]');
    expect(await valid('box')).toBe(false);
  });

  it('submits once every required control is on', async () => {
    await page.click('#box [role=checkbox]');
    await page.click('#switch [role=switch]');
    expect(await formValid()).toBe(true);
    const before = await submits();
    await page.click('#send');
    expect(await submits()).toBe(before + 1);
  });
});
