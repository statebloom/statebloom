// @vitest-environment node
//
// The name check works out an accessible name by itself. Here its answer is compared with the engine's:
// Chromium hands out its accessibility tree over CDP. Firefox and WebKit hand theirs to no test, so in
// those the answer is compared with Playwright's computation, which runs on the engine's DOM and styles.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { serveFixture } from './overlays/overlay-browser.test.support.js';
import type { PolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const source = (file: string): string => JSON.stringify(join(here, file));

const entry = `
import { accessibleName } from ${source('name-check.ts')};
import { defineRadioGroup } from ${source('radio-group.ts')};
import { defineSelect } from ${source('overlays/select.ts')};
import { defineToggleGroup } from ${source('toggle-group.ts')};
const internals = new WeakMap();
customElements.define('named-inside', class extends HTMLElement {
  constructor() {
    super();
    const own = this.attachInternals();
    own.role = 'button';
    own.ariaLabel = 'From internals';
    internals.set(this, own);
  }
});
defineSelect('sb');
defineRadioGroup('sb');
defineToggleGroup('sb');
window.nameOf = (selector) => {
  const element = document.querySelector(selector);
  return accessibleName(element, internals.get(element));
};
window.ready = true;
`;

const icon = '<svg width="16" height="16" aria-hidden="true"><path d="M0 0h16v16H0z"/></svg>';
const titled = '<svg width="16" height="16" role="img"><title>Delete</title></svg>';

const css = `
.undisplayed { display: none; }
#generated::before { content: 'Add'; }
`;

/** Each case is one element with the id of the case, and whether it has a name. */
const cases: ReadonlyArray<readonly [name: string, markup: string, named: boolean]> = [
  ['text', '<button id="text">Save</button>', true],
  ['aria-label', `<button id="aria-label" aria-label="Save">${icon}</button>`, true],
  [
    'labelledby-hidden',
    `<span id="t1" hidden>Save</span><button id="labelledby-hidden" aria-labelledby="t1">${icon}</button>`,
    true,
  ],
  [
    'labelledby-empty',
    `<span id="t2"></span><button id="labelledby-empty" aria-labelledby="t2">${icon}</button>`,
    false,
  ],
  ['icon-only', `<button id="icon-only">${icon}</button>`, false],
  ['icon-title', `<button id="icon-title">${titled}</button>`, true],
  ['img-alt', '<button id="img-alt"><img alt="Delete" src="data:,"></button>', true],
  [
    'hidden-text',
    `<button id="hidden-text">${icon}<span class="undisplayed">Delete</span></button>`,
    false,
  ],
  ['generated', '<button id="generated"></button>', true],
  ['wrapped', '<label>Email <input id="wrapped"></label>', true],
  ['label-for', '<label for="label-for">Email</label><input id="label-for">', true],
  ['bare-input', '<input id="bare-input">', false],
  ['placeholder', '<input id="placeholder" placeholder="Email">', true],
  ['title', '<input id="title" title="Email">', true],
  ['wrapped-button', '<label>Close <button id="wrapped-button"></button></label>', true],
  ['internals', '<named-inside id="internals"></named-inside>', true],
  [
    'select-placeholder',
    '<sb-select><sb-select-trigger id="select-placeholder">Choose</sb-select-trigger><sb-select-content></sb-select-content></sb-select>',
    false,
  ],
  [
    'select-labelled',
    '<label for="s1">Fruit</label><sb-select id="s1"><sb-select-trigger id="select-labelled">Choose</sb-select-trigger><sb-select-content></sb-select-content></sb-select>',
    true,
  ],
  [
    'shadow-label',
    '<sb-select><sb-select-trigger id="t3" aria-label="Fruit">Choose</sb-select-trigger><sb-select-content></sb-select-content></sb-select><button id="shadow-label" aria-labelledby="t4"></button><sb-select><sb-select-trigger id="t4">Apples</sb-select-trigger><sb-select-content></sb-select-content></sb-select>',
    true,
  ],
  [
    'radio-group',
    '<label for="radio-group">Plan</label><sb-radio-group id="radio-group"><sb-radio value="a">A</sb-radio></sb-radio-group>',
    true,
  ],
  ['toggle-icon', `<sb-toggle id="toggle-icon">${icon}</sb-toggle>`, false],
  ['toggle-title', `<sb-toggle id="toggle-title">${titled}</sb-toggle>`, true],
  [
    'toolbar',
    '<sb-toggle-group id="toolbar"><sb-toggle value="a">A</sb-toggle></sb-toggle-group>',
    false,
  ],
];

declare global {
  interface Window {
    nameOf: (selector: string) => string;
  }
}

/** Names that Playwright's computation cannot see, so only an engine's tree can confirm them. */
const UNSEEN_BY_PLAYWRIGHT: Readonly<Record<string, true>> = {
  internals: true,
  'shadow-label': true,
};

const requested = process.env['STATEBLOOM_ENGINES']?.split(',').map((engine) => engine.trim());
const engines = Object.entries({ chromium, firefox, webkit }).filter(
  ([engine]) => requested?.includes(engine) ?? true
);

/** The name in the engine's tree, or in Playwright's computation where there is no tree to read. */
async function engineName(page: Page, engine: string, id: string): Promise<string> {
  if (engine !== 'chromium') {
    const snapshot = await page.locator(`#${id}`).ariaSnapshot();
    return /^- [\w-]+ "([^"]*)"/.exec(snapshot)?.[1] ?? '';
  }
  const client = await page.context().newCDPSession(page);
  const { root } = await client.send('DOM.getDocument');
  const { nodeId } = await client.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: `#${id}`,
  });
  const { nodes } = await client.send('Accessibility.getPartialAXTree', {
    fetchRelatives: false,
    nodeId,
  });
  await client.detach();
  return String(nodes[0]?.name?.value ?? '');
}

describe.each(engines)('accessible names in %s', (engine, type) => {
  let server: PolicyPage;
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    server = await serveFixture(entry, cases.map(([, markup]) => `<div>${markup}</div>`).join(''), {
      css,
    });
    browser = await type.launch();
    page = await browser.newPage();
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
    await server?.close();
  }, scaled(30_000));

  it.each(cases)('%s', async (id, _markup, named) => {
    const own = await page.evaluate((selector) => window.nameOf(selector), `#${id}`);
    expect(own !== '').toBe(named);
    if (engine !== 'chromium' && UNSEEN_BY_PLAYWRIGHT[id] === true) return;
    expect((await engineName(page, engine, id)) !== '').toBe(named);
  });
});
