// @vitest-environment node
//
// The components that open something, on one page under the policy an application gets: a dialog, a
// combobox, a select, a date picker and a menu, with both stylesheets. Serving it with
// `servePolicyPage` fails this file on a violation, Trusted Types included. The module's request is
// held until the test lets it go, so `pre-upgrade.css` is seen at work under the same policy.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const local = (file: string): string => JSON.stringify(resolve(here, file));
const view = (entry: string): string =>
  JSON.stringify(fileURLToPath(import.meta.resolve(`@statebloom/view${entry}`)));

const entry = `
import { html, registerIcons } from ${view('')};
import { defineCombobox, defineMenu, defineSelect } from ${view('/overlays')};
import { defineDatePicker } from ${local('date-picker.ts')};
import { openDialog } from ${local('dialog.ts')};
registerIcons({
  ArrowLeft: { directional: true, fragment: html\`<path d="M15 18l-6-6 6-6" />\` },
  ArrowRight: { directional: true, fragment: html\`<path d="M9 18l6-6-6-6" />\` },
  Calendar: html\`<rect x="3" y="4" width="18" height="18" rx="2" />\`,
});
defineCombobox();
defineDatePicker();
defineMenu();
defineSelect();
Object.assign(document.getElementById('city'), {
  label: 'City',
  options: [{ label: 'Athens', value: 'ath' }, { label: 'Berlin', value: 'ber' }],
});
document.getElementById('open').addEventListener('click', () => {
  const handle = openDialog({ heading: 'Rename', body: 'Text', onClose: () => handle.dispose() });
});
document.body.dataset.ready = 'true';
`;

const fixture = `<!doctype html><html data-theme="light"><meta charset="utf-8"><title>policy fixture</title>
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/pre-upgrade.css">
<button id="open" type="button">Open</button>
<sb-combobox id="city"></sb-combobox>
<sb-select id="country" value="pt">
  <sb-select-trigger aria-label="Country">Choose a country</sb-select-trigger>
  <sb-select-content>
    <sb-select-item value="de">Germany</sb-select-item>
    <sb-select-item value="pt">Portugal</sb-select-item>
  </sb-select-content>
</sb-select>
<sb-date-picker id="due" label="Due" value="2026-06-10"></sb-date-picker>
<sb-menu><button type="button" data-menu-trigger>Actions</button>
  <div data-menu-content><button type="button" data-menu-item>Rename</button></div></sb-menu>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-policy-'));
  try {
    const input = join(dir, 'entry.ts');
    writeFileSync(input, entry);
    const result = await build({
      configFile: false,
      envFile: false,
      logLevel: 'silent',
      root: here,
      build: { write: false, target: 'esnext', minify: false, rollupOptions: { input } },
    });
    const chunk = [result]
      .flat()
      .flatMap((r) => ('output' in r ? r.output : []))
      .find((o) => o.type === 'chunk' && o.isEntry);
    if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
    return chunk.code;
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

let server: PolicyPage;

beforeAll(async () => {
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': await bundle(),
    '/pre-upgrade.css': readFileSync(resolve(here, '../pre-upgrade.css')),
    '/styles.css': readFileSync(resolve(here, '../styles.css')),
  });
}, scaled(60_000));

afterAll(() => server?.close());

describe.each([chromium, firefox, webkit])('components under the policy', (type) => {
  const engine = type.name();
  const release = Promise.withResolvers<void>();
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    page = await browser.newPage();
    await page.route('**/bundle.js', async (route) => {
      await release.promise;
      await route.continue();
    });
    await page.goto(server.url, { waitUntil: 'commit' });
    await page.waitForSelector('sb-menu', { state: 'attached' });
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close();
  }, scaled(30_000));

  it(`pre-upgrade.css hides the popups until the module has run in ${engine}`, async () => {
    await page.locator('[data-menu-trigger]').waitFor();
    expect(await page.locator('[data-menu-item]').isVisible()).toBe(false);
    expect(await page.locator('#country sb-select-item').first().isVisible()).toBe(false);
    release.resolve();
    await page.waitForSelector('body[data-ready]');
    await page.click('[data-menu-trigger]');
    expect(await page.locator('[data-menu-item]').isVisible()).toBe(true);
    await page.keyboard.press('Escape');
  });

  it(`sb-select-trigger shows the chosen label from its shadow root in ${engine}`, async () => {
    const trigger = page.locator('#country sb-select-trigger');
    const shown = () =>
      trigger.evaluate((element) => {
        const { height, width } = element.getBoundingClientRect();
        return { sized: height > 0 && width > 0, text: element.shadowRoot?.textContent?.trim() };
      });
    expect(await shown()).toEqual({ sized: true, text: 'Portugal' });
    await trigger.click();
    await page.click('#country sb-select-item[value="de"]');
    expect(await shown()).toEqual({ sized: true, text: 'Germany' });
  });

  it(`a dialog, a combobox and a date picker open and take a choice in ${engine}`, async () => {
    await page.click('#open');
    expect(await page.locator('dialog[open]').isVisible()).toBe(true);
    await page.click('[data-dialog-close]');
    await page.waitForSelector('dialog', { state: 'detached' });

    await page.click('#city input');
    await page.click('#city [role="option"]:nth-child(2)');
    expect(await page.inputValue('#city input')).toBe('Berlin');

    await page.click('#due [data-date-picker-trigger]');
    await page.click('[data-date="2026-06-15"]');
    expect(await page.locator('#due').evaluate((element) => Reflect.get(element, 'value'))).toBe(
      '2026-06-15'
    );
  });
});
