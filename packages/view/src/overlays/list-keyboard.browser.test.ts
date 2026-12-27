// @vitest-environment node
//
// The keyboard model of the command palette, combobox and select, driven with real key presses in
// Chromium. jsdom has no sequential-focus navigation (Tab) and no text caret, so "Tab leaves the
// widget" and "Home moves the caret" can only be observed in a real engine. The widgets are bundled
// by Vite and served from a loopback origin; the page loads no stylesheet.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const path = (name: string): string => JSON.stringify(resolve(here, name));

const entry = `
import { defineCombobox } from ${path('combobox.ts')};
import { defineCommand } from ${path('command-element.ts')};
import { defineSelect } from ${path('select.ts')};
defineCombobox();
defineCommand();
defineSelect('sb');
Object.assign(document.getElementById('combo'), {
  label: 'City',
  options: ['Berlin', 'Bergen', 'Madrid'].map((label) => ({ label, value: label.toLowerCase() })),
});
Object.assign(document.getElementById('big'), {
  label: 'Big',
  options: Array.from({ length: 5000 }, (_, i) => ({ label: 'Option ' + i, value: 'v' + i })),
});
Object.assign(document.getElementById('palette'), {
  label: 'Command palette',
  items: ['Open file', 'Settings', 'Export as CSV', 'Search files', 'Set theme'].map((label, i) => ({
    id: String(i),
    label,
    disabled: label === 'Export as CSV',
  })),
});
document.getElementById('big').addEventListener('change', (event) => {
  window.pickedBig = event.target.value;
});
document.getElementById('palette').addEventListener('item-activate', (event) => {
  window.ran = event.detail.item.id;
});
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>list keyboard fixture</title>
<button id="before" type="button">Before</button>
<sb-command id="palette"></sb-command>
<button id="after" type="button">After</button>
<sb-combobox id="combo"></sb-combobox>
<sb-combobox id="big"></sb-combobox>
<sb-select id="sel" value="pt">
  <sb-select-trigger aria-label="Country">Choose a country</sb-select-trigger>
  <sb-select-content>
    <sb-select-item value="de">Germany</sb-select-item>
    <sb-select-item value="pt">Portugal</sb-select-item>
    <sb-select-item value="es">Spain</sb-select-item>
  </sb-select-content>
</sb-select>
<button id="sel-after" type="button">After select</button>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-list-keyboard-')), 'entry.ts');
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
let context: BrowserContext | undefined;
let page: Page;

beforeAll(async () => {
  const code = await bundle();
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
  browser = await chromium.launch();
  context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  page = await context.newPage();
  const { port } = server.address() as AddressInfo;
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
}, scaled(60_000));

afterAll(async () => {
  await page?.close().catch(() => undefined);
  await context?.close().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  server?.close();
}, scaled(30_000));

const activeId = (): Promise<string> => page.evaluate(() => document.activeElement?.id ?? '');

describe('command palette', () => {
  it('Tab from the input moves on to the next field, not through the results', async () => {
    await page.locator('#palette input').focus();
    await page.keyboard.type('se');
    expect(await page.locator('#palette [role="gridcell"]').count()).toBeGreaterThan(1);
    await page.keyboard.press('Tab');
    expect(await activeId()).toBe('after');
  });

  it('Shift+Tab from the input moves back past the results', async () => {
    await page.locator('#palette input').focus();
    await page.keyboard.press('Shift+Tab');
    expect(await activeId()).toBe('before');
  });

  it('a result stays clickable', async () => {
    await page.locator('#palette input').focus();
    await page.locator('#palette [role="gridcell"]').filter({ hasText: 'Settings' }).click();
    expect(await page.evaluate(() => (window as { ran?: string }).ran)).toBe('1');
  });
});

describe('combobox', () => {
  it('Home and End move the text caret while the list is open', async () => {
    const input = page.locator('#combo input');
    await input.focus();
    await page.keyboard.type('Ber');
    expect(await page.locator('#combo [role="option"]').count()).toBe(2);
    await page.keyboard.press('Home');
    await page.keyboard.type('X');
    expect(await input.inputValue()).toBe('XBer');
    await page.keyboard.press('End');
    await page.keyboard.type('Y');
    expect(await input.inputValue()).toBe('XBerY');
  });

  it('writes no aria-activedescendant when nothing matches', async () => {
    const input = page.locator('#combo input');
    await input.focus();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('zzz');
    await page.keyboard.press('ArrowUp');
    expect(await input.getAttribute('aria-activedescendant')).toBeNull();
  });
});

describe('combobox with thousands of options', () => {
  it('renders a capped window and still selects with a real click, which keeps focus in the input', async () => {
    const input = page.locator('#big input');
    await input.focus();
    await page.keyboard.type('Option 1');
    expect(await page.locator('#big [role="option"]').count()).toBe(100);
    expect(await page.locator('#big [data-combobox-more]').textContent()).toContain('1011 more');
    await page.locator('#big').getByText('Option 12', { exact: true }).click();
    expect(await page.evaluate(() => (window as { pickedBig?: string }).pickedBig)).toBe('v12');
    expect(await input.inputValue()).toBe('Option 12');
    expect(await activeId()).toBe(await input.evaluate((el) => el.id));
  });

  it('typing to narrow reaches an option that was behind the cap', async () => {
    const input = page.locator('#big input');
    await input.focus();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Option 4999');
    await page.locator('#big [role="option"]').first().click();
    expect(await page.evaluate(() => (window as { pickedBig?: string }).pickedBig)).toBe('v4999');
  });
});

describe('select', () => {
  it('Tab commits the highlighted option and focus moves to the next field', async () => {
    const trigger = page.locator('#sel sb-select-trigger');
    await trigger.focus();
    await page.keyboard.press('ArrowDown'); // opens on Portugal
    await page.keyboard.press('Home'); // Germany
    await page.keyboard.press('Tab');
    expect(await activeId()).toBe('sel-after');
    expect(
      await page.evaluate(() => (document.getElementById('sel') as { value?: string }).value)
    ).toBe('de');
    expect(await trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('is announced with its name and the chosen label, or the text of its author', async () => {
    const client = await context!.newCDPSession(page);
    const announced = async (): Promise<unknown> => {
      const { nodes } = await client.send('Accessibility.getFullAXTree');
      return nodes.find(({ name }) => name?.value === 'Country')?.value?.value;
    };
    expect(await announced()).toBe('Germany');
    const select = (value: string): Promise<void> =>
      page.evaluate((next) => {
        (document.getElementById('sel') as HTMLElement & { value: string }).value = next;
      }, value);
    await select('');
    expect(await announced()).toBe('Choose a country');
    await select('de');
  });

  it('Escape closes without committing', async () => {
    const trigger = page.locator('#sel sb-select-trigger');
    await trigger.focus();
    await page.keyboard.press('ArrowDown'); // opens on Germany
    await page.keyboard.press('End'); // Spain
    await page.keyboard.press('Escape');
    expect(
      await page.evaluate(() => (document.getElementById('sel') as { value?: string }).value)
    ).toBe('de');
  });
});
