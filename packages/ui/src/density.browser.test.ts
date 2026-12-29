// @vitest-environment node
//
// `data-density="compact"` and a coarse pointer, on every control, against the checked-in `styles.css`:
// custom properties, `calc()` and media queries need a real engine, and the engines lay native fields
// out differently. The components are bundled by Vite and served from a loopback origin. What the
// gallery shows beyond these, open overlays included, is measured by `pnpm check:gallery`.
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
const source = (file: string): string => JSON.stringify(resolve(here, file));
const view = (file: string): string => source(`../node_modules/@statebloom/view/dist/${file}.js`);

const entry = `
import { html, registerIcons, render, svg } from ${view('index')};
import { combobox, defineCombobox, command, defineCommand } from ${view('overlays/index')};
import { formClasses } from ${view('forms/index')};
import { defineTable } from ${view('table-element')};
import { accordionTriggerClass } from ${source('accordion.ts')};
import { defineBreadcrumb, breadcrumb } from ${source('breadcrumb.ts')};
import { button } from ${source('button.ts')};
import { checkbox, defineCheckbox } from ${source('checkbox.ts')};
import { datePicker, defineDatePicker } from ${source('date-picker.ts')};
import { declarativeForm } from ${source('forms/declarative-form-element.ts')};
import { defineNumberInput, numberInput } from ${source('number-input.ts')};
import { defineOtpInput, otpInput } from ${source('otp-input.ts')};
import { defineInput, input } from ${source('input.ts')};
import { menubarTriggerClass, menuItemClass, menuTriggerClass } from ${source('menu.ts')};
import { pagination } from ${source('pagination.ts')};
import { radioCardClass } from ${source('radio-card.ts')};
import { segmentedItemClass } from ${source('segmented-control.ts')};
import { selectItemClass, selectTriggerClass } from ${source('select.ts')};
import { defineSlider, slider } from ${source('slider.ts')};
import { defineSwitch, switchControl } from ${source('switch.ts')};
import { defineTabs } from ${source('tabs.ts')};
import { defineTextarea, textarea } from ${source('textarea.ts')};
for (const define of [defineBreadcrumb, defineCheckbox, defineCombobox, defineCommand, defineDatePicker,
  defineInput, defineOtpInput, defineNumberInput, defineSlider, defineSwitch, defineTable, defineTabs, defineTextarea]) define();
registerIcons({ Calendar: svg\`<path d="M0 0h24v24H0z" />\` });
const items = [{ id: 'apple', label: 'Apple', value: 'apple' }];
const sizes = ['sm', 'md', 'lg'];
const at = (name, content) => html\`<div data-control=\${name}>\${content}</div>\`;
const region = () => html\`
  \${sizes.map((size) => html\`
    \${at('button-' + size, button({ size }, 'Save'))}
    \${at('outline-' + size, button({ size, variant: 'outline' }, 'Save'))}
    \${at('input-' + size, input({ hideLabel: true, label: 'Name', size, value: 'Ågjpq' }))}
    \${at('addon-' + size, input({ hideLabel: true, label: 'Price', size, value: '12', prefixAddon: { kind: 'text', content: 'EUR' } }))}
    \${at('trigger-' + size, html\`<div role="button" class=\${selectTriggerClass({ size })}>Ågjpq</div>\`)}
    \${at('number-' + size, numberInput({ label: 'Seats', hideLabel: true, size, value: 5 }))}
    \${at('date-' + size, datePicker({ label: 'Date', hideLabel: true, size }))}
    \${at('entry-' + size, datePicker({ label: 'Date', hideLabel: true, size, textEntry: true, value: '2026-01-15' }))}
    \${at('textarea-' + size, textarea({ hideLabel: true, label: 'Note', size, value: 'Ågjpq' }))}
  \`)}
  \${at('combobox-md', combobox({ hideLabel: true, options: items, label: 'Fruit', value: 'apple' }))}
  \${at('select-md', html\`<select aria-label="Fruit" class=\${formClasses.select}><option>Ågjpq</option></select>\`)}
  \${at('command', command({ items, label: 'Go' }))}
  \${at('otp', otpInput({ hideLabel: true, label: 'Code' }))}
  \${at('checkbox', checkbox({ label: 'Accept' }))}
  \${at('authored-checkbox', html\`<sb-checkbox><label><input type="checkbox"> Accept</label></sb-checkbox>\`)}
  \${at('checkbox-card', checkbox({ label: 'Accept', layout: 'card' }))}
  \${at('radio-card', html\`<div role="radio" aria-checked="false" class=\${radioCardClass()}>Plan</div>\`)}
  \${at('segment', html\`<button class=\${segmentedItemClass()}>Day</button>\`)}
  \${at('tab', html\`<sb-tabs label="Views" value="all" .tabClass=\${'sb:px-3 sb:py-1.5 sb:text-sm'} .tabs=\${[{ content: 'All', id: 'all-tab', value: 'all' }]}></sb-tabs>\`)}
  \${at('accordion', html\`<div role="button" class=\${accordionTriggerClass()}>Shipping</div>\`)}
  \${at('menu-trigger', html\`<button class=\${menuTriggerClass()}>Actions</button>\`)}
  \${at('menu-item', html\`<button class=\${menuItemClass()}>Rename</button>\`)}
  \${at('menubar-item', html\`<button class=\${menubarTriggerClass()}>File</button>\`)}
  \${at('option', html\`<div role="option" aria-selected="false" class=\${selectItemClass()}>Apple</div>\`)}
  \${at('page', pagination({ page: 1, pageCount: 3 }))}
  \${at('slider', slider({ label: 'Volume', value: 40 }))}
  \${at('switch', switchControl({ label: 'Alerts' }))}
  \${at('breadcrumb', breadcrumb({ items: [{ href: '#a', label: 'Home' }, { href: '#b', label: 'Here' }] }))}
  \${at('form', declarativeForm({
    commit: () => {}, initialValues: {}, parse: () => ({ data: {}, success: true }), submitLabel: 'Submit',
    fields: [
      { kind: 'number', label: 'Count', name: 'count' },
      { kind: 'checkbox', label: 'Accept', name: 'accept' },
      { kind: 'select', label: 'Fruit', name: 'fruit', options: items },
    ],
  }))}
  \${at('table', html\`<sb-table caption="Tasks" class="grid-host" .rowHeight=\${36} .rows=\${[{ id: '1' }]}
    .rowId=\${(row) => row.id} .columns=\${[{ cell: (row) => row.id, header: 'Id', id: 'id' }]}></sb-table>\`)}
\`;
render(region(), document.getElementById('whole'));
render(region(), document.getElementById('part'));
`;

/** What a pointer operates in the controls whose tag is larger or smaller than that. */
const PARTS: Record<string, string> = {
  command: '[role="combobox"]',
  otp: '[data-otp-index]',
  checkbox: '[role="checkbox"]',
  'authored-checkbox': 'input',
  'checkbox-card': 'label',
  switch: '[role="switch"]',
  slider: 'sb-slider',
  form: 'button[type="submit"]',
  breadcrumb: 'a',
  table: '[role="row"]',
};
const OPERATED =
  'button, input, select, textarea, [role="button"], [role="option"], [role="radio"], [role="tab"]';

const fixture = `<!doctype html><html lang="en" data-theme="light"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>density fixture</title>
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/fixture.css">
<main><div id="whole"></div><div id="part"></div></main>
<script type="module" src="/bundle.js"></script>`;

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

const SIZES = ['sm', 'md', 'lg'] as const;
/** WCAG 1.4.12, over the styles of the page. */
const TEXT_SPACING = `*, *::before, *::after {
  line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }`;

let server: PolicyPage;

beforeAll(async () => {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-density-')), 'entry.ts');
  writeFileSync(entryFile, entry);
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: here,
    build: { write: false, target: 'esnext', minify: false, rollupOptions: { input: entryFile } },
  });
  const chunk = [result]
    .flat()
    .flatMap((r) => ('output' in r ? r.output : []))
    .find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': chunk.code,
    '/styles.css': readFileSync(resolve(here, '../styles.css'), 'utf8'),
    '/fixture.css':
      'body { margin: 8px; font-family: sans-serif; } [data-control] { margin-block-end: 48px; }' +
      ' .grid-host { height: 120px; }',
    '/spacing.css': TEXT_SPACING,
    '/zoom.css': 'html { font-size: 200%; }',
  });
}, scaled(60_000));

afterAll(() => server?.close());

type Heights = Readonly<Record<string, number>>;

/** The height of every control of a region, by name. */
const heights = (page: Page, region: string): Promise<Heights> =>
  page.evaluate(
    ([id, parts, operated]) =>
      Object.fromEntries(
        [...document.querySelectorAll<HTMLElement>(`#${id} > [data-control]`)].map((control) => {
          const name = control.dataset['control']!;
          const element = control.querySelector(parts[name] ?? operated);
          if (element === null) throw new Error(`nothing to measure in ${name}`);
          // The border of a field with an addon is on the row around the field.
          const box = name.startsWith('addon-') ? element.parentElement! : element;
          return [name, Math.round(box.getBoundingClientRect().height * 10) / 10];
        })
      ),
    [region, PARTS, OPERATED] as const
  );

/** Single-line fields and text boxes whose content is taller than the room for it. */
const cut = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-control] :is(input, select, button, label, div)'
      ),
    ]
      .filter((element) => {
        const style = getComputedStyle(element);
        if (element.matches('input:not([type="checkbox"]), select')) {
          const px = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0;
          const line = px('line-height') || px('font-size');
          const room = [
            'padding-top',
            'padding-bottom',
            'border-top-width',
            'border-bottom-width',
          ].reduce((left, name) => left - px(name), element.getBoundingClientRect().height);
          return room < line - 0.1;
        }
        return (
          /hidden|clip/.test(style.overflowY) &&
          element.clientHeight > 1 &&
          element.closest('sb-table') === null &&
          element.scrollHeight > element.clientHeight + 1
        );
      })
      .map((element) => `${element.closest<HTMLElement>('[data-control]')?.dataset['control']}`)
  );

describe.each(engines)('density and target size in %s', (_name, type) => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));

  afterAll(() => browser?.close());

  async function open(width: number, hasTouch = false): Promise<Page> {
    const context = await browser.newContext({ hasTouch, viewport: { width, height: 800 } });
    const page = await context.newPage();
    await page.goto(server.url);
    await page.waitForSelector('#part [data-control="table"] [role="row"]', { state: 'attached' });
    return page;
  }

  const setCompact = (page: Page, selector: string): Promise<void> =>
    page.$eval(
      selector,
      (element) => void (element as HTMLElement).setAttribute('data-density', 'compact')
    );

  it.each([1280, 390])('compact makes every control smaller at %i px', async (width) => {
    const page = await open(width);
    const before = await heights(page, 'whole');
    await setCompact(page, '#part');
    const part = await heights(page, 'part');
    expect(await heights(page, 'whole'), 'outside the compact subtree').toEqual(before);

    // The switch has its own size, a grid row has the height the application gives it, and a
    // breadcrumb link is text at the smallest target.
    const same = ['breadcrumb', 'switch', 'table'];
    for (const [name, height] of Object.entries(part)) {
      if (same.includes(name)) expect(height, name).toBe(before[name]);
      else expect(height, name).toBeLessThan(before[name]!);
    }
    await setCompact(page, 'html');
    expect(await heights(page, 'whole'), 'on <html>').toEqual(part);
    await page.context().close();
  });

  it('controls of one size have one height, at both densities', async () => {
    const page = await open(1280);
    const inRow = (all: Heights, size: string): Set<number | undefined> =>
      new Set(
        ['button', 'outline', 'input', 'addon', 'trigger', 'number', 'date', 'entry']
          .map((kind) => `${kind}-${size}`)
          .concat(size === 'md' ? ['combobox-md', 'select-md', 'form', 'command'] : [])
          .map((name) => all[name])
      );
    await setCompact(page, '#part');
    const whole = await heights(page, 'whole');
    const part = await heights(page, 'part');
    expect(SIZES.map((size) => [...inRow(whole, size)])).toEqual([[32], [40], [48]]);
    expect(SIZES.map((size) => [...inRow(part, size)])).toEqual([[25.6], [32], [38.4]]);
    await page.context().close();
  });

  it.each([1280, 390])(
    'compact cuts no text at %i px',
    async (width) => {
      for (const sheet of [undefined, '/zoom.css', '/spacing.css']) {
        const page = await open(width);
        await setCompact(page, 'html');
        if (sheet !== undefined) await page.addStyleTag({ url: sheet });
        expect(await cut(page), sheet).toEqual([]);
        await page.context().close();
      }
      // Three pages, each with a context of its own.
    },
    scaled(30_000)
  );

  it('every control is 44px high with a coarse pointer, also compact, and 320px holds the page', async () => {
    const page = await open(320, true);
    await setCompact(page, '#part');
    // The row of a checkbox and of a switch is its label; the slider's is the band around its track.
    const rows = await page.$$eval(
      '[data-control$="checkbox"] label, [data-control="switch"] label, [data-control="form"] label:has(input)',
      (labels) => labels.map((label) => label.getBoundingClientRect().height)
    );
    expect(rows).toHaveLength(8);
    for (const height of rows) expect(height).toBeGreaterThanOrEqual(43.9);
    const exempt = ['authored-checkbox', 'breadcrumb', 'checkbox', 'switch', 'table'];
    for (const region of ['whole', 'part']) {
      for (const [name, height] of Object.entries(await heights(page, region))) {
        if (exempt.includes(name)) continue;
        expect(height, `${region} ${name}`).toBeGreaterThanOrEqual(name === 'slider' ? 0 : 43.9);
      }
    }
    const band = await page.$$eval('[data-slider-track]', (tracks) =>
      tracks.map((track) => Number.parseFloat(getComputedStyle(track, '::before').height))
    );
    for (const height of band) expect(height).toBeCloseTo(44, 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.context().close();
  });
});
