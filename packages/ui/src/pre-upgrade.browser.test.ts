// @vitest-environment node
//
// `pre-upgrade.css` in real browser engines.
//
// Layout shift: the component gallery is loaded with its element definitions held back, which is a
// page whose module has not arrived. The gallery sets the options of its elements as properties, so
// the test first writes them as attributes, the way a server or a static page would have. Then it
// releases the definitions and compares the height of every section that uses an element.
//
// The limit is 8 CSS px per section. Reservations are boxes from the spacing scale, lines of text and
// the text of attributes, so what is left is line box rounding and the baseline of an empty inline box,
// a few px in a section with many elements. Every element written in HTML is held to it: an instance is
// left out only if a script sets its content (`SCRIPT_CONTENT`), which no markup can hold. The test
// also replaces a long hint or error message with one short line, since its wrapping depends on the
// width of the page, and takes out the browser's own margin under the paragraph of such a note, which
// an application's reset removes or keeps.
//
// The gallery writes few elements in HTML, so `AUTHORED` writes the HTML form of each kind that has
// one, and each of its blocks is held to the same limit.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type BrowserType } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import {
  accordionClass,
  accordionHeadingClass,
  accordionItemClass,
  accordionPanelClass,
  accordionTriggerClass,
} from './accordion.js';
import { preUpgradeCss } from './pre-upgrade.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const LIMIT = 8;

/**
 * The properties that hold what an element shows and that have no attribute. An instance with one of
 * them set to an object (a list, a template, a node) has content that a script sets.
 */
const SCRIPT_CONTENT = [
  'action',
  'actions',
  'columns',
  'data',
  'description',
  'fields',
  'files',
  'heading',
  'icon',
  'items',
  'marks',
  'media',
  'message',
  'prefixAddon',
  'rejects',
  'conflicts',
  'rows',
  'suffixAddon',
  'tabs',
];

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
const measureCss = `[data-script-content] { display: none !important; }
:is(sb-date-picker, sb-file-input, sb-input, sb-otp-input, sb-number-input, sb-textarea) p { margin-block-end: 0; }
#lines, #authored { width: 600px; }
#authored .narrow { width: 384px; }`;

/**
 * Writes the options a script set on the pending elements as the attributes of a static page, and
 * marks the instances whose content a script set.
 */
function writeAttributes(scriptContent: readonly string[]): void {
  for (const element of document.querySelectorAll<HTMLElement>('main *')) {
    if (!element.localName.startsWith('sb-')) continue;
    for (const [name, set] of Object.entries(element)) {
      if (name.startsWith('_')) continue;
      if (scriptContent.includes(name) && set !== null && typeof set === 'object') {
        element.dataset.scriptContent = '';
      }
      if (!['string', 'number', 'boolean'].includes(typeof set)) continue;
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

const accordionItem = (value: string, open: boolean): string =>
  `<sb-accordion-item class="${accordionItemClass()}" value="${value}"${open ? ' open' : ''}>
    <h4 class="${accordionHeadingClass()}">
      <sb-accordion-trigger class="${accordionTriggerClass()}">${value}</sb-accordion-trigger>
    </h4>
    <sb-accordion-panel class="${accordionPanelClass()}">
      Orders placed before noon ship the same day.
    </sb-accordion-panel>
  </sb-accordion-item>`;

const shell = (header: string): string => `<div class="narrow"><sb-app-shell>${header}
  <nav aria-label="Areas"><sb-side-nav><ul><li><a href="#a">Overview</a></li>
    <li><a href="#b">Tasks</a></li><li><a href="#c">Costs</a></li></ul></sb-side-nav></nav>
  <section><p>Twelve open tasks.</p></section></sb-app-shell></div>`;

/** The HTML form of each kind the gallery fills by script, or writes in one form only. */
const AUTHORED: Record<string, string> = {
  'accordion with no item open': `<sb-accordion class="${accordionClass()}" collapsible>
    ${accordionItem('Shipping', false)}${accordionItem('Returns', false)}</sb-accordion>`,
  'accordion with an open item': `<sb-accordion class="${accordionClass()}">
    ${accordionItem('Shipping', true)}${accordionItem('Returns', false)}</sb-accordion>`,
  'narrow shell with a header': shell('<header><strong>Acme</strong></header>'),
  'narrow shell without a header': shell(''),
  callout: '<sb-callout heading="Drafts are private"></sb-callout>',
  'callout with a long description': `<sb-callout tone="info" dismissible heading="You are offline"
    description="Your changes are kept on this device, and they are sent to the server when the connection is back again."></sb-callout>`,
  'empty state': `<sb-empty-state heading="No projects yet"
    description="Projects group the tasks, files and people of one piece of work."></sb-empty-state>`,
  'small empty state': '<sb-empty-state size="sm" heading="Nothing here"></sb-empty-state>',
  'error state': `<sb-error-state message="The project list could not be loaded."
    action-label="Retry"></sb-error-state>`,
  'error banner': `<sb-error-state layout="banner" message="The project list could not be loaded."
    action-label="Retry" secondary-action-label="Go back"></sb-error-state>`,
  item: '<sb-item heading="Maya Okafor" description="Research"></sb-item>',
  'written callout': `<sb-callout tone="info" dismissible><h3 data-callout-heading>You are offline</h3>
    <p data-callout-description>Your changes are kept on this device.</p>
    <div data-callout-action><a href="#retry">Retry</a></div></sb-callout>`,
  'written empty state': `<sb-empty-state><h3 data-empty-state-heading>No projects yet</h3>
    <p data-empty-state-description>Projects group the tasks of one piece of work.</p>
    <div data-empty-state-action><a href="#new">New project</a></div></sb-empty-state>`,
  'written error state': `<sb-error-state><p data-error-state-message>The list could not be loaded.</p>
    <div data-error-state-actions><a href="#retry">Retry</a></div></sb-error-state>`,
  'written item': `<sb-item><p data-item-heading>Maya Okafor</p><p data-item-description>Research</p></sb-item>`,
  'written item with media and actions': `<sb-item><div data-item-media>MO</div>
    <p data-item-heading>Maya Okafor</p><p data-item-description>Research</p>
    <div data-item-actions><a href="#edit">Edit</a></div></sb-item>`,
  'written breadcrumb': `<sb-breadcrumb><nav aria-label="Breadcrumb"><ol><li><a href="#a">Home</a></li>
    <li><a href="#b">Acme Corp</a></li><li aria-current="page">Riverside Tower</li></ol></nav></sb-breadcrumb>`,
  'wrapping written breadcrumb': `<div class="narrow"><sb-breadcrumb><ol>
    <li><a href="#a">Home</a></li><li><a href="#b">Acme Construction Corporation</a></li>
    <li><a href="#c">Riverside Tower, north block</a></li><li aria-current="page">Level 3 fit-out</li>
    </ol></sb-breadcrumb></div>`,
  'written avatar': `<sb-avatar initials="AL"><img alt="Ada Lovelace"
    src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></sb-avatar>`,
  pagination: '<sb-pagination page="3" page-count="20" label="Results"></sb-pagination>',
  'written pagination': `<sb-pagination><nav aria-label="Written results"><ul>
    <li><a rel="prev" href="?page=1">Previous</a></li><li><a href="?page=1">1</a></li>
    <li><a href="?page=2" aria-current="page">2</a></li><li><a href="?page=3">3</a></li>
    <li><a rel="next" href="?page=3">Next</a></li></ul></nav></sb-pagination>`,
  skeleton: '<sb-skeleton root-class="w-1/2"></sb-skeleton>',
  'sync status': '<sb-sync-status></sb-sync-status><sb-sync-status pending="2"></sb-sync-status>',
  'textarea with rows': '<sb-textarea label="Release notes" rows="8"></sb-textarea>',
  'authored textarea with rows': `<sb-textarea hint="Note"><label>Note <textarea rows="8"></textarea></label>
    </sb-textarea>`,
  'typed date': '<sb-date-picker label="Due" text-entry></sb-date-picker>',
  'typed date range': '<sb-date-picker label="Stay" text-entry mode="range"></sb-date-picker>',
};

const pair = (element: string): string => `${element} ${element}`;

/** What shares a line once it is defined, each in a block of its own. */
const INLINE_LINES = [
  pair('<sb-switch label="Alerts"></sb-switch>'),
  pair('<sb-switch><label>Alerts <input type="checkbox"></label></sb-switch>'),
  pair('<sb-checkbox label="Alerts"></sb-checkbox>'),
  pair('<sb-checkbox><label>Alerts <input type="checkbox"></label></sb-checkbox>'),
  pair('<sb-avatar alt="Ada Lovelace" initials="AL"></sb-avatar>'),
  'Send alerts <sb-switch aria-label="Alerts"></sb-switch> for every message',
  pair(
    '<sb-avatar><img alt="Ada" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></sb-avatar>'
  ),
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
  const blocks = Object.entries(AUTHORED)
    .map(([name, markup]) => `<div data-authored="${name}">${markup}</div>`)
    .join('');
  const withAuthored = index.replace('<body>', `<body><div id="authored">${blocks}</div>`);
  server = await servePolicyPage({
    ...files,
    '/': index,
    '/lines.html': withLines,
    '/authored.html': withAuthored,
  });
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
      await page.evaluate(writeAttributes, SCRIPT_CONTENT);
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
    'keeps every element written in HTML in place',
    async () => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.addInitScript(holdDefinitions);
      await page.goto(`${server.url}authored.html`);
      await page.waitForSelector('main section[id="virtual-list"] sb-virtual-list', {
        state: 'attached',
      });
      await page.addStyleTag({ url: '/pre-upgrade.css' });
      await page.addStyleTag({ url: '/measure.css' });
      const heights = () =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('#authored > div')].map(
            (block) => [block.dataset.authored!, block.getBoundingClientRect().height] as const
          )
        );
      const before = await heights();
      await page.evaluate(() => {
        const heldWindow = window as unknown as HeldWindow; // set by `holdDefinitions`
        heldWindow.releaseElements();
      });
      await page.waitForFunction(() =>
        [...document.querySelectorAll('#authored *')]
          .filter((element) => element.localName.startsWith('sb-'))
          .every((element) => element.matches(':defined'))
      );
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
      const after = await heights();
      await page.close();

      const shifts = after.map(
        ([name, height], i) => [name, Math.round(height - before[i]![1])] as const
      );
      expect(shifts.filter(([, shift]) => Math.abs(shift) > LIMIT)).toEqual([]);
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

  it('leaves a popup with the popover attribute to the browser, which opens it at once', async () => {
    const page = await browser.newPage();
    await page.goto(
      server.add(
        `<!doctype html><html><head></head><body>
<sb-menu><button type="button" data-menu-trigger popovertarget="menu">Plan</button>
  <div id="menu" data-menu-content popover><a href="#settings" data-menu-item>Settings</a></div></sb-menu>
<sb-popover><button type="button" data-popover-trigger popovertarget="panel">Share</button>
  <div id="panel" data-popover-content popover><a href="#link">Link</a></div></sb-popover></body></html>`,
        [stylesheet]
      )
    );
    for (const [trigger, link] of [
      ['[data-menu-trigger]', '[data-menu-item]'],
      ['[data-popover-trigger]', '[data-popover-content] a'],
    ] as const) {
      expect(await page.locator(link).isVisible()).toBe(false);
      await page.click(trigger);
      expect(await page.locator(link).isVisible()).toBe(true);
      await page.click(trigger);
      expect(await page.locator(link).isVisible()).toBe(false);
    }
    await page.close();
  });

  it('shows only the open accordion panel until scripts define it, and every one without them', async () => {
    const url = server.add(
      `<!doctype html><html><head></head><body>${AUTHORED['accordion with an open item']}</body></html>`,
      [stylesheet]
    );
    for (const [javaScriptEnabled, shown] of [
      [true, [true, false]],
      [false, [true, true]],
    ] as const) {
      const context = await browser.newContext({ javaScriptEnabled });
      const page = await context.newPage();
      await page.goto(url);
      const panels = page.locator('sb-accordion-panel');
      await expect
        .poll(() => Promise.all([panels.nth(0).isVisible(), panels.nth(1).isVisible()]))
        .toEqual(shown);
      await context.close();
    }
  });

  it('hides nothing with JavaScript off', async () => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(server.add(POPUPS, [stylesheet]));
    expect(await page.locator('[data-menu-item]').isVisible()).toBe(true);
    expect(await page.locator('sb-select-item').isVisible()).toBe(true);
    await context.close();
  });
});
