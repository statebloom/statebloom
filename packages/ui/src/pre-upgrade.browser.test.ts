// @vitest-environment node
//
// `pre-upgrade.css` in real browser engines.
//
// Layout shift: the component gallery is loaded with its element definitions held back, which is a
// page whose module has not arrived. The gallery sets the options of its elements as properties, so
// the test first writes them as attributes, the way a server or a static page would have. Then it
// releases the definitions and compares the height of every section that uses an element.
//
// The limit is 8 CSS px per section. Reservations are boxes from the spacing scale and one line of
// text, so what is left is line box rounding and the baseline of an empty inline box, a few px in a
// section with many elements. Four things are taken out, because a stylesheet cannot know them:
// the elements in UNRESERVED, which are not rendered in either measurement; the files a script put into
// a file input, which no markup can hold; the wrapping of a long
// hint or error message, which the test replaces with one short line; and the browser's own margin
// under the paragraph of such a note, which an application's reset removes or keeps.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type BrowserType } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { preUpgradeCss } from './pre-upgrade.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const LIMIT = 8;

/**
 * Elements whose size is not known before they are defined; `pre-upgrade.ts` says why for each. A
 * skeleton with a class of the page has the size that class gives it. A narrow shell shows its links
 * until it is defined, and then hides them.
 */
const UNRESERVED = [
  'sb-accordion',
  '[data-narrow-shell]',
  'sb-breadcrumb',
  'sb-callout',
  'sb-checkbox-group',
  'sb-command',
  'sb-data-list',
  'sb-date-picker[text-entry]',
  'sb-declarative-form',
  'sb-empty-state',
  'sb-error-state',
  'sb-item',
  'sb-pagination',
  'sb-reject-notice',
  'sb-resizable',
  'sb-skeleton[root-class]',
  'sb-sync-status',
  'sb-tabs',
  'sb-textarea[rows]',
  'sb-textarea:has(textarea[rows])',
].join(', ');

const stylesheet = readFileSync(new URL('../pre-upgrade.css', import.meta.url), 'utf8');
const gallery = resolve(fileURLToPath(import.meta.url), '../../../../examples/gallery');

/** The page's window once `holdDefinitions` has run in it. */
type HeldWindow = Window & { releaseElements: () => void };

/** Queues every definition until `releaseElements()`, and answers `customElements.get` for them. */
function holdDefinitions(): void {
  const define = customElements.define.bind(customElements);
  const get = customElements.get.bind(customElements);
  const held = new Map<string, [CustomElementConstructor, ElementDefinitionOptions | undefined]>();
  customElements.define = (name, ctor, options) => void held.set(name, [ctor, options]);
  customElements.get = (name) => held.get(name)?.[0] ?? get(name);
  // This function runs in the page, whose window gets the one member the test calls.
  const heldWindow = window as unknown as HeldWindow;
  heldWindow.releaseElements = () => {
    customElements.define = define;
    customElements.get = get;
    for (const [name, [ctor, options]] of held) define(name, ctor, options);
  };
}

/** What the measurement leaves out: see the top of this file. */
const measureCss = `${UNRESERVED} { display: none !important; }
:is(sb-date-picker, sb-file-input, sb-input, sb-otp-input, sb-number-input, sb-textarea) p { margin-block-end: 0; }
sb-file-input ul { display: none; }
#lines { width: 600px; }`;

/** Writes the options a script set on the pending elements as the attributes of a static page. */
function writeAttributes(): void {
  for (const element of document.querySelectorAll<HTMLElement>('main *')) {
    if (!element.localName.startsWith('sb-')) continue;
    for (const [name, set] of Object.entries(element)) {
      if (name.startsWith('_') || !['string', 'number', 'boolean'].includes(typeof set)) continue;
      const value = name === 'hint' || name === 'errorMessage' ? 'Note' : set;
      if (value !== set) Object.assign(element, { [name]: value });
      const attribute = name.replaceAll(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      if (value !== false) element.setAttribute(attribute, value === true ? '' : String(value));
    }
  }
}

/** Heights of the sections that hold an element. */
function sectionHeights(): Record<string, number> {
  return Object.fromEntries(
    [...document.querySelectorAll('main section[id]')]
      .filter((section) =>
        [...section.querySelectorAll('*')].some((e) => e.localName.startsWith('sb-'))
      )
      .map((section) => [section.id, section.getBoundingClientRect().height])
  );
}

const POPUPS = `<!doctype html><head><title>popups</title></head>
<sb-menu><button data-menu-trigger>Actions</button>
  <div data-menu-content><button data-menu-item>Rename</button></div></sb-menu>
<sb-popover><button data-popover-trigger>More</button>
  <div data-popover-content><a href="#help">Help</a></div></sb-popover>
<sb-select><sb-select-trigger>Choose</sb-select-trigger>
  <sb-select-content><sb-select-item value="a">Alpha</sb-select-item></sb-select-content></sb-select>
<sb-input><label>Name <input></label></sb-input>`;

const pair = (element: string): string => `${element} ${element}`;

/** What shares a line once it is defined, each in a block of its own. */
const INLINE_LINES = [
  pair('<sb-switch label="Alerts"></sb-switch>'),
  pair('<sb-switch><label>Alerts <input type="checkbox"></label></sb-switch>'),
  pair('<sb-checkbox label="Alerts"></sb-checkbox>'),
  pair('<sb-checkbox><label>Alerts <input type="checkbox"></label></sb-checkbox>'),
  pair('<sb-avatar alt="Ada Lovelace" initials="AL"></sb-avatar>'),
  'Send alerts <sb-switch aria-label="Alerts"></sb-switch> for every message',
];

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

let server: PolicyPage;

beforeAll(async () => {
  const result = await build({
    root: gallery,
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    build: { write: false },
  });
  const files: Record<string, string | Uint8Array> = {
    '/theme.js': readFileSync(resolve(gallery, 'public/theme.js')),
    '/pre-upgrade.css': stylesheet,
    '/measure.css': measureCss,
  };
  for (const { output } of [result].flat().filter((r) => 'output' in r)) {
    for (const file of output) {
      files[`/${file.fileName}`] = file.type === 'chunk' ? file.code : file.source;
    }
  }
  const index = String(files['/index.html']);
  const lines = INLINE_LINES.map((line) => `<div>${line}</div>`).join('');
  const withLines = index.replace('<body>', `<body><div id="lines">${lines}</div>`);
  server = await servePolicyPage({ ...files, '/': index, '/lines.html': withLines });
}, scaled(60_000));

afterAll(() => server?.close());

describe.each(engines)('pre-upgrade.css in %s', (_name, type) => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));

  afterAll(async () => {
    await browser.close();
  });

  it.each([
    ['', false],
    [', at compact density', false],
    [', with a coarse pointer', true],
  ])(
    'keeps every section of the gallery in place when the elements are defined late%s',
    async (state, hasTouch) => {
      const page = await browser.newPage({ hasTouch, viewport: { width: 1280, height: 800 } });
      await page.addInitScript(holdDefinitions);
      await page.goto(`${server.url}${state.includes('compact') ? '?density=compact' : ''}`);
      await page.waitForSelector('main section[id="virtual-list"] sb-virtual-list', {
        state: 'attached',
      });
      await page.addStyleTag({ url: '/pre-upgrade.css' });
      await page.addStyleTag({ url: '/measure.css' });
      await page.evaluate(writeAttributes);
      const before = await page.evaluate(sectionHeights);
      await page.evaluate(() => {
        const heldWindow = window as unknown as HeldWindow; // set by `holdDefinitions`
        heldWindow.releaseElements();
      });
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
      const after = await page.evaluate(sectionHeights);
      await page.close();

      const shifts = Object.entries(after)
        .map(([id, height]) => [id, Math.round(height - before[id]!)] as const)
        .filter(([, shift]) => Math.abs(shift) > LIMIT);
      expect(Object.keys(after).length).toBeGreaterThan(30);
      expect(Object.fromEntries(shifts)).toEqual({});
    },
    scaled(60_000)
  );

  it(
    'keeps switches, checkboxes and avatars in their line, side by side and in a sentence',
    async () => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.addInitScript(holdDefinitions);
      await page.goto(`${server.url}lines.html`);
      await page.waitForSelector('main section[id="virtual-list"] sb-virtual-list', {
        state: 'attached',
      });
      await page.addStyleTag({ url: '/pre-upgrade.css' });
      await page.addStyleTag({ url: '/measure.css' });
      const heights = () =>
        page.evaluate(() =>
          [...document.querySelectorAll('#lines > div')].map(
            (line) => line.getBoundingClientRect().height
          )
        );
      const before = await heights();
      await page.evaluate(() => {
        const heldWindow = window as unknown as HeldWindow; // set by `holdDefinitions`
        heldWindow.releaseElements();
      });
      await page.waitForFunction(() =>
        [...document.querySelectorAll('#lines *')].every((element) => element.matches(':defined'))
      );
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
      const after = await heights();
      await page.close();

      const shifts = INLINE_LINES.map((line, i) => [line, after[i]! - before[i]!] as const);
      expect(shifts.filter(([, shift]) => Math.abs(shift) > LIMIT)).toEqual([]);
    },
    scaled(60_000)
  );

  it.each(['sb', 'acme'])(
    'hides popups of %s- elements until the sheet gives up on them',
    async (prefix) => {
      const page = await browser.newPage();
      await page.goto(
        server.add(POPUPS.replaceAll(/(<\/?)sb-/g, `$1${prefix}-`), [preUpgradeCss(prefix)])
      );
      const shown = (selector: string) => page.locator(selector).isVisible();
      expect(await shown('[data-menu-item]')).toBe(false);
      expect(await shown('[data-popover-content] a')).toBe(false);
      expect(await shown(`${prefix}-select-item`)).toBe(false);
      expect(await shown('[data-menu-trigger]')).toBe(true);
      expect(await shown('input')).toBe(true);
      // The end of the delay, without waiting for it.
      await page.evaluate(() => {
        for (const animation of document.getAnimations()) animation.finish();
      });
      expect(await shown('[data-menu-item]')).toBe(true);
      expect(await shown('[data-popover-content] a')).toBe(true);
      expect(await shown(`${prefix}-select-item`)).toBe(true);
      await page.close();
    }
  );

  it('hides nothing with JavaScript off', async () => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(server.add(POPUPS, [stylesheet]));
    expect(await page.locator('[data-menu-item]').isVisible()).toBe(true);
    expect(await page.locator('sb-select-item').isVisible()).toBe(true);
    await context.close();
  });
});
