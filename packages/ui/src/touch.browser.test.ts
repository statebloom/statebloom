// @vitest-environment node
//
// Touch input on the interactive components: a finger tap in each engine, and the two gestures with
// a touch path of their own (long press on a context menu, dragging a resizable separator). The
// components are bundled by Vite and served with the checked-in ui stylesheet from a loopback
// origin, in a context that has a touch screen. Held and moving contacts are sent through the
// DevTools protocol, so the gesture tests run in Chromium only.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const source = (file: string): string => JSON.stringify(resolve(here, file));
const stylesheet = readFileSync(resolve(here, '../styles.css'), 'utf8');

const entry = `
import { defineAccordion, defineRadioGroup, defineResizable, defineToggleGroup, html, render } from '@statebloom/view';
import { defineCommand, defineContextMenu, defineMenu, defineMenubar, defineSelect } from '@statebloom/view/overlays';
import { button } from ${source('button.ts')};
import { checkboxGroup } from ${source('checkbox-group.ts')};
import { defineInputOtp } from ${source('input-otp.ts')};
import { defineTabs } from ${source('tabs.ts')};
import { defineTextarea } from ${source('textarea.ts')};
for (const define of [defineAccordion, defineCommand, defineContextMenu, defineInputOtp, defineMenu,
  defineMenubar, defineRadioGroup, defineResizable, defineSelect, defineTabs, defineTextarea, defineToggleGroup]) define();
window.log = [];
const record = (name) => () => window.log.push(name);
render(button({ on: { click: record('button') } }, 'Save'), document.getElementById('button'));
document.getElementById('checkboxes').append(
  checkboxGroup({ label: 'Notify', items: [{ label: 'Email', value: 'email', checked: false }], onChange: () => {} }).element);
const tabs = document.querySelector('sb-tabs');
const show = (selected) => {
  tabs.configuration = { ariaLabel: 'Sections', selected, onChange: show,
    tabs: [{ content: 'One', value: 'one' }, { content: 'Two', value: 'two' }] };
};
show('one');
document.querySelector('sb-command').configuration = { label: 'Commands', placeholder: 'Type', emptyLabel: 'None',
  items: [{ id: 'new', label: 'New project', run: record('command') }] };
document.querySelector('sb-input-otp').configuration = { label: 'Code', length: 4 };
document.querySelector('sb-textarea').configuration = { label: 'Notes', name: 'notes' };
document.addEventListener('click', (event) => {
  const item = event.target.closest('[data-menu-item], [data-context-menu-item]');
  if (item) window.log.push(item.textContent.trim());
});
window.ready = true;
`;

const fixtures: Record<string, string> = {
  button: '<div id="button"></div>',
  checkbox: '<div id="checkboxes"></div>',
  accordion:
    '<sb-accordion type="single" collapsible><sb-accordion-item value="a"><h4><sb-accordion-trigger>More</sb-accordion-trigger></h4><sb-accordion-panel>Body</sb-accordion-panel></sb-accordion-item></sb-accordion>',
  radio:
    '<sb-radio-group aria-label="Conflict"><sb-radio value="server">Server</sb-radio></sb-radio-group>',
  toggle:
    '<sb-toggle-group aria-label="Range" type="single"><sb-toggle value="day">Day</sb-toggle></sb-toggle-group>',
  select:
    '<sb-select><sb-select-trigger aria-label="Country">Choose</sb-select-trigger><sb-select-content aria-label="Country"><sb-select-item value="de">Germany</sb-select-item></sb-select-content></sb-select>',
  menu: '<sb-menu><button type="button" data-menu-trigger>Actions</button><div data-menu-content><button type="button" data-menu-item>Rename</button></div></sb-menu>',
  menubar:
    '<sb-menubar aria-label="Document"><button type="button" data-menubar-item>File</button><div data-menu-content><button type="button" data-menu-item>New</button></div></sb-menubar>',
  context:
    '<sb-context-menu><div data-context-menu-trigger style="width:200px;height:60px">report.pdf</div><div data-context-menu-content><button type="button" data-context-menu-item>Open</button></div></sb-context-menu>',
  resizable:
    '<sb-resizable aria-label="Panes" orientation="vertical" value="30" min="20" max="70" step="5" style="display:flex;width:400px;height:200px"><div data-resizable-pane>Left</div><div data-resizable-gutter><div data-resizable-handle style="width:24px;height:100px"></div><button type="button" data-resizable-step="increase">+</button></div><div data-resizable-pane>Right</div></sb-resizable>',
};

const fixture = `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>touch fixture</title>
<link rel="stylesheet" href="/styles.css">
<body style="margin:0;padding:16px;display:grid;gap:12px;justify-items:start">
${Object.values(fixtures).join('')}
<sb-tabs></sb-tabs><sb-command></sb-command><sb-input-otp></sb-input-otp><sb-textarea></sb-textarea>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-touch-')), 'entry.ts');
  writeFileSync(entryFile, entry);
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: here,
    // The entry is a temporary file, so its package imports resolve as this directory's do.
    plugins: [
      {
        name: 'resolve-from-package',
        enforce: 'pre',
        resolveId(id) {
          if (!id.startsWith('@statebloom/')) return null;
          return this.resolve(id, resolve(here, 'button.ts'), {
            skipSelf: true,
          });
        },
      },
    ],
    build: {
      write: false,
      target: 'esnext',
      minify: false,
      rollupOptions: { input: entryFile },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
    'output' in r ? r.output : []
  );
  const chunk = outputs.find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  return chunk.code;
}

let server: Server;
let url: string;

beforeAll(async () => {
  const code = await bundle();
  server = createServer((req, res) => {
    const [type, body] =
      req.url === '/bundle.js'
        ? ['text/javascript', code]
        : req.url === '/styles.css'
          ? ['text/css', stylesheet]
          : ['text/html', fixture];
    res.setHeader('content-type', type);
    res.end(body);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}, scaled(60_000));

afterAll(() => {
  server?.close();
});

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

const attr = (page: Page, selector: string, name: string): Promise<string | null> =>
  page.locator(selector).first().getAttribute(name);

const log = (page: Page): Promise<string[]> =>
  page.evaluate(() => (globalThis as unknown as { log: string[] }).log);

async function load(page: Page): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
}

// Firefox makes no click of a tap whose touchend comes more than `apz.max_tap_time` (300ms) after its
// touchstart. Playwright sends the two back to back, but the page handles the touchstart in between,
// so a stall there loses the click. The limit is put out of reach.
const launchOptions = { firefoxUserPrefs: { 'apz.max_tap_time': 600_000 } };

describe.each(engines)('a finger tap in %s', (_name, type) => {
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch(launchOptions);
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  beforeEach(async () => {
    page = await browser!.newPage({
      hasTouch: true,
      viewport: { width: 700, height: 900 },
    });
    await load(page);
  }, scaled(30_000));

  afterEach(async () => {
    await page?.close().catch(() => undefined);
  });

  // `tap()` resolves after the page has handled the click, so its effect is read once. `expect.poll`
  // would add its own deadline of 1s, which a slow browser can miss on the first read.
  it.each([
    ['accordion', 'sb-accordion-trigger', 'aria-expanded'],
    ['checkbox group', '#checkboxes [role="checkbox"] >> nth=1', 'aria-checked'],
    ['radio card', 'sb-radio', 'aria-checked'],
    ['segmented control', 'sb-toggle', 'aria-pressed'],
    ['tabs', '[role="tab"] >> nth=1', 'aria-selected'],
  ])('works the %s', async (_component, selector, state) => {
    await page.locator(selector).tap();
    expect(await attr(page, selector, state)).toBe('true');
  });

  it('presses a button and runs a command row', async () => {
    await page.locator('#button button').tap();
    await page.locator('sb-command [role="row"] button').tap();
    expect(await log(page)).toEqual(['button', 'command']);
  });

  it('focuses the input OTP and, through its label, the textarea', async () => {
    const focused = (): Promise<string> => page.evaluate(() => document.activeElement!.localName);
    await page.locator('sb-input-otp input').tap();
    expect(await focused()).toBe('input');
    await page.locator('sb-textarea label').tap();
    expect(await focused()).toBe('textarea');
  });

  it('resizes with a step button', async () => {
    await page.locator('[data-resizable-step="increase"]').tap();
    expect(await attr(page, '[data-resizable-handle]', 'aria-valuenow')).toBe('35');
  });

  it('chooses a select option', async () => {
    await page.locator('sb-select-trigger').tap();
    await page.locator('sb-select-item').tap();
    const value = (): Promise<string> =>
      page.evaluate(
        () => (document.querySelector('sb-select') as unknown as { value: string }).value
      );
    expect(await value()).toBe('de');
  });

  it.each([
    ['menu', '[data-menu-trigger]', 'sb-menu [data-menu-item]', 'Rename'],
    ['menubar', '[data-menubar-item]', 'sb-menubar [data-menu-item]', 'New'],
    ['context menu', '[data-context-menu-trigger]', '[data-context-menu-item]', 'Open'],
  ])('opens the %s and runs an item', async (_component, trigger, item, label) => {
    await page.locator(trigger).tap();
    await page.locator(item).tap();
    expect(await log(page)).toEqual([label]);
    await expect.poll(() => page.locator(item).isVisible()).toBe(false);
  });
});

describe('touch gestures in chromium', () => {
  let browser: Browser | undefined;
  let page: Page;
  let touch: (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    x?: number,
    y?: number
  ) => Promise<void>;

  beforeAll(async () => {
    browser = await chromium.launch();
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  beforeEach(async () => {
    page = await browser!.newPage({
      hasTouch: true,
      viewport: { width: 700, height: 900 },
    });
    const cdp = await page.context().newCDPSession(page);
    touch = async (type, x, y) => {
      await cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: x === undefined ? [] : [{ x, y: y! }],
      });
    };
    await load(page);
  }, scaled(30_000));

  afterEach(async () => {
    await page?.close().catch(() => undefined);
  });

  const centre = async (selector: string): Promise<{ x: number; y: number }> => {
    const box = (await page.locator(selector).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };

  it('a long press opens the context menu and lifting the finger leaves it open', async () => {
    const { x, y } = await centre('[data-context-menu-trigger]');
    await touch('touchStart', x, y);
    await expect.poll(() => page.locator('[data-context-menu-item]').isVisible()).toBe(true);
    await touch('touchEnd');
    expect(await page.locator('[data-context-menu-item]').isVisible()).toBe(true);
  });

  it('a finger drags the resizable separator', async () => {
    const { x, y } = await centre('[data-resizable-handle]');
    await touch('touchStart', x, y);
    for (let step = 1; step <= 10; step += 1) await touch('touchMove', x + step * 8, y + step);
    await touch('touchEnd');
    await expect
      .poll(async () => Number(await attr(page, '[data-resizable-handle]', 'aria-valuenow')))
      .toBeGreaterThan(40);
  });
});
