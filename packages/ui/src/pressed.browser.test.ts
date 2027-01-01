// @vitest-environment node
//
// The pressed look of `@statebloom/ui`'s controls and of table rows, with the checked-in stylesheet and
// a held mouse button, in three engines (#1157). `:active` matches every ancestor of what is pressed, so
// a row has to tell a press on its own text from one on a control inside it. Disabled controls stay put,
// and under forced colors, which drop backgrounds, there is still a cue. Forced colors are emulated
// through Playwright, which Chromium honours; the other engines skip that case.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const viewDist = resolve(here, '../../view/dist');
const stylesheet = readFileSync(resolve(here, '../styles.css'), 'utf8');
const path = (file: string): string => JSON.stringify(file);

const entry = `
import { html } from ${path(resolve(viewDist, 'index.js'))};
import { defineTable } from ${path(resolve(viewDist, 'table-element.js'))};
import { defineCheckbox } from ${path(resolve(here, 'checkbox.ts'))};
import { defineSwitch } from ${path(resolve(here, 'switch.ts'))};
import { defineCombobox } from ${path(resolve(viewDist, 'overlays/combobox.js'))};
defineCombobox();
document.querySelector('sb-combobox').options = [
  { value: 'a', label: 'Apple' },
  { value: 'b', label: 'Pear' },
];
defineCheckbox();
defineSwitch();
defineTable();
const table = document.querySelector('sb-table');
table.columns = [
  { key: 'title', header: 'Task', sortable: true, cell: (row) => row.title },
  {
    key: 'actions',
    header: 'Actions',
    cell: () => html\`<button type="button" id="edit">Edit</button>
      <button type="button" id="locked" disabled>Locked</button>\`,
  },
];
table.rowId = (row) => row.title;
table.rows = [{ title: 'Write' }];
await table.updateComplete;
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>pressed fixture</title>
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/fixture.css">
<body>
<sb-switch id="switch" label="On"></sb-switch>
<sb-switch id="switch-off" label="Off" disabled></sb-switch>
<sb-checkbox id="card" layout="card" label="Card"></sb-checkbox>
<sb-checkbox id="card-off" layout="card" label="Locked card" disabled></sb-checkbox>
<sb-table caption="Tasks" row-height="40"></sb-table>
<sb-combobox label="Fruit"></sb-combobox>
<script type="module" src="/bundle.js"></script>`;

const css = `sb-table { height: 200px; width: 500px; }`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-pressed-')), 'entry.ts');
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

let server: PolicyPage;

beforeAll(async () => {
  const code = await bundle();
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': code,
    '/styles.css': stylesheet,
    '/fixture.css': css,
  });
}, scaled(60_000));

afterAll(() => server?.close());

interface Look {
  readonly background: string;
  readonly outline: string;
  readonly translate: string;
}

const ROW = '[data-rowindex="0"]';
const TEXT_CELL = `${ROW} [role=gridcell]:first-child`;

describe.each(engines)('pressed state in %s', (name, type) => {
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    page = await browser.newPage();
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  const look = (selector: string): Promise<Look> =>
    page.locator(selector).evaluate((element) => {
      const { backgroundColor, outlineStyle, translate } = getComputedStyle(element);
      return { background: backgroundColor, outline: outlineStyle, translate };
    });

  /** How `measured` looks while the mouse is held on `target`. Released elsewhere: no click. */
  const held = async (target: string, measured = target): Promise<Look> => {
    const box = (await page.locator(target).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    const pressed = await look(measured);
    await page.mouse.move(0, 0);
    await page.mouse.up();
    return pressed;
  };

  it('tints a row pressed on its text, and a sortable header', async () => {
    const rest = await look(ROW);
    expect((await held(TEXT_CELL, ROW)).background).not.toBe(rest.background);
    const header = '[data-sortable]';
    const plain = await look(header);
    expect((await held(header)).background).not.toBe(plain.background);
  });

  it.each(['#edit', '#locked'])('leaves the row alone when %s inside it is pressed', async (id) => {
    const rest = await look(ROW);
    expect((await held(id, ROW)).background).toBe(rest.background);
  });

  it('tints a combobox option, whose list keeps focus in the field', async () => {
    await page.locator('sb-combobox input').click();
    const option = '[role=option]:nth-of-type(2)';
    const rest = await look(option);
    expect((await held(option)).background).not.toBe(rest.background);
    await page.keyboard.press('Escape');
  });

  it.each([
    ['#switch [role=switch]', '#switch-off [role=switch]'],
    ['#card label', '#card-off label'],
  ])('moves %s and not its disabled twin', async (enabled, disabled) => {
    expect((await held(enabled)).translate).toBe('0px 1px');
    expect((await held(disabled)).translate).not.toBe('0px 1px');
  });

  it.skipIf(name !== 'chromium')('still shows a press under forced colors', async () => {
    await page.emulateMedia({ forcedColors: 'active' });
    expect((await look(ROW)).outline).toBe('none');
    expect((await held(TEXT_CELL, ROW)).outline).toBe('solid');
    expect((await held('#switch [role=switch]')).translate).toBe('0px 1px');
    await page.emulateMedia({ forcedColors: null });
  });
});
