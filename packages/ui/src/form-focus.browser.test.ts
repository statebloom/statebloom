// @vitest-environment node
//
// Focus behaviour of the form controls in real browser engines: `focus()` on the hosts, label
// clicks, the `<input>` node surviving an addon appearing, and Enter in a date entry submitting
// the form. jsdom never moves real focus or submits a form from a key press, so only a real engine
// shows it. The sources are bundled by Vite and served from a loopback origin with a small fixture
// page.
import { createRequire } from 'node:module';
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
const viewPath = JSON.stringify(createRequire(import.meta.url).resolve('@statebloom/view'));

const entry = `
import { html, registerIcons } from ${viewPath};
import { defineInput } from ${path('input.ts')};
import { defineSlider } from ${path('slider.ts')};
import { defineDatePicker } from ${path('date-picker.ts')};
import { defineDeclarativeForm } from ${path('forms/declarative-form-element.ts')};
// The date picker renders these icons; a host registers its own catalog at boot.
registerIcons({
  ArrowLeft: { directional: true, fragment: html\`<path d="M15 18l-6-6 6-6" />\` },
  ArrowRight: { directional: true, fragment: html\`<path d="M9 18l6-6-6-6" />\` },
  Calendar: html\`<rect x="3" y="4" width="18" height="18" rx="2" />\`,
});
defineInput();
defineSlider();
defineDatePicker();
defineDeclarativeForm();
window.submits = 0;
const form = document.getElementById('form');
form.addEventListener('submit', (e) => { e.preventDefault(); window.submits += 1; });
document.getElementById('input').label = 'Name';
document.getElementById('slider').configuration = { label: 'Volume', value: 5 };
document.getElementById('range').configuration = { label: 'Price', value: [2, 8] };
document.getElementById('dp-entry').configuration = { label: 'Start date', textEntry: true };
document.getElementById('dp-trigger').configuration = { label: 'End date' };
document.getElementById('decl').configuration = {
  cancelLabel: 'Cancel',
  fields: [
    { kind: 'input', label: 'First', name: 'first' },
    { kind: 'input', label: 'Second', name: 'second' },
  ],
  initialValues: { first: '', second: '' },
  onCancel: () => {},
  onCommit: () => {},
  parse: (draft) => ({ data: draft, success: true }),
  submitLabel: 'Save',
};
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>focus fixture</title>
<form id="form">
  <sb-input id="input"></sb-input>
  <sb-slider id="slider"></sb-slider>
  <sb-slider id="range"></sb-slider>
  <sb-date-picker id="dp-entry"></sb-date-picker>
  <sb-date-picker id="dp-trigger"></sb-date-picker>
</form>
<sb-declarative-form id="decl"></sb-declarative-form>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-form-focus-')), 'entry.ts');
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

describe.each(engines)('form control focus in %s', (_name, type) => {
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
    await page.waitForSelector('#dp-trigger [data-dp-trigger]');
  }, scaled(60_000));

  // Close the page, then the context, then the browser, each independent of the others so a
  // browser that failed to launch (or a close that throws) cannot leave the process running.
  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  /** `id` plus tag of the focused element, or the tag of `document.activeElement` when it has no id. */
  const active = (): Promise<string> =>
    page.evaluate(() => {
      const el = document.activeElement;
      return el === null ? 'null' : `${el.tagName.toLowerCase()}#${el.id}`;
    });

  const blur = (): Promise<void> =>
    page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });

  it('keeps the same focused <input> and caret when an addon appears and disappears', async () => {
    await page.focus('#input input');
    await page.keyboard.type('abc');
    await page.evaluate(async () => {
      const input = document.querySelector('#input input') as HTMLInputElement & { __mark?: true };
      input.__mark = true;
      const host = document.querySelector('sb-input')!;
      host.suffixAddon = { content: 'kg', kind: 'text' };
      await host.updateComplete;
    });
    const withAddon = await page.evaluate(() => {
      const input = document.querySelector('#input input') as HTMLInputElement & { __mark?: true };
      return {
        focused: document.activeElement === input,
        marked: input.__mark === true,
        caret: input.selectionStart,
        value: input.value,
      };
    });
    expect(withAddon).toEqual({ caret: 3, focused: true, marked: true, value: 'abc' });

    await page.evaluate(async () => {
      const host = document.querySelector('sb-input')!;
      host.suffixAddon = undefined;
      await host.updateComplete;
    });
    const withoutAddon = await page.evaluate(() => {
      const input = document.querySelector('#input input') as HTMLInputElement & { __mark?: true };
      return { focused: document.activeElement === input, marked: input.__mark === true };
    });
    expect(withoutAddon).toEqual({ focused: true, marked: true });
  });

  it('focus() on a slider focuses its first thumb, single and range', async () => {
    await blur();
    await page.evaluate(() => (document.getElementById('slider') as HTMLElement).focus());
    expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('slider');
    expect(await page.evaluate(() => document.activeElement?.closest('sb-slider')?.id)).toBe(
      'slider'
    );
    await blur();
    await page.evaluate(() => (document.getElementById('range') as HTMLElement).focus());
    expect(
      await page.evaluate(() => document.activeElement?.getAttribute('data-thumb-index'))
    ).toBe('0');
  });

  it('clicking a slider label focuses the first thumb', async () => {
    await blur();
    await page.click('#range label');
    expect(
      await page.evaluate(() => document.activeElement?.getAttribute('data-thumb-index'))
    ).toBe('0');
    await blur();
    await page.click('#slider label');
    expect(await page.evaluate(() => document.activeElement?.closest('sb-slider')?.id)).toBe(
      'slider'
    );
  });

  it('focus() on a date picker focuses the entry input, or the trigger without text entry', async () => {
    await blur();
    await page.evaluate(() => (document.getElementById('dp-entry') as HTMLElement).focus());
    expect(await active()).toMatch(/^input#/);
    expect(await page.evaluate(() => document.activeElement?.closest('sb-date-picker')?.id)).toBe(
      'dp-entry'
    );
    await blur();
    await page.evaluate(() => (document.getElementById('dp-trigger') as HTMLElement).focus());
    expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-dp-trigger'))).toBe(
      true
    );
    expect(await page.evaluate(() => document.activeElement?.closest('sb-date-picker')?.id)).toBe(
      'dp-trigger'
    );
  });

  it('clicking the label of a picker-only date picker focuses its trigger', async () => {
    await blur();
    await page.click('#dp-trigger label');
    expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-dp-trigger'))).toBe(
      true
    );
    // It focuses, not opens: no dialog appears from a label click.
    expect(await page.locator('#dp-trigger [role=dialog]').count()).toBe(0);
  });

  it('clicking the label of a text-entry date picker still focuses its input', async () => {
    await blur();
    await page.click('#dp-entry label');
    expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-dp-input'))).toBe(
      true
    );
  });

  it('focus() on the declarative form focuses its first control', async () => {
    await blur();
    await page.evaluate(() => (document.getElementById('decl') as HTMLElement).focus());
    expect(
      await page.evaluate(() => document.activeElement?.closest('sb-input')?.getAttribute('name'))
    ).toBe('first');
  });

  it('Enter after a successful date commit submits the form; a rejected entry does not', async () => {
    const submits = (): Promise<number> =>
      page.evaluate(() => (globalThis as unknown as { submits: number }).submits);
    const before = await submits();
    await page.fill('#dp-entry input', 'not a date');
    await page.press('#dp-entry input', 'Enter');
    expect(await submits()).toBe(before);
    expect(await page.locator('#dp-entry [data-dp-error]').count()).toBe(1);

    await page.fill('#dp-entry input', '2026-01-02');
    await page.press('#dp-entry input', 'Enter');
    expect(await submits()).toBe(before + 1);
    expect(await page.inputValue('#dp-entry input')).toBe('2026-01-02');
  });
});
