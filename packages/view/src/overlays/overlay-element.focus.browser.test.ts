// @vitest-environment node
//
// `OverlayElement`'s focus placement, driven with real key presses: Tab wraps at the dialog's real
// Tab stops (a hidden input after the last control does not let focus leave), `autofocus` and
// `initialFocus` choose the initial focus, and focus is restored to a fallback when the opener has
// left the document, including when the overlay itself is removed while open. jsdom has no
// sequential focus navigation and no layout, so only a real engine shows these. WebKit is left out:
// its Tab skips buttons unless the platform's full keyboard access is on.
import { chromium, firefox, type Browser, type BrowserType, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';
import { overlaySource, serveFixture } from './overlay-browser.test.support.js';
import type { PolicyPage } from '../policy-page.test.support.js';

// `openOverlay(html, options)` focuses `#opener`, then opens an overlay whose content is `html`.
// `initialFocus` and `fallbackFocus` name element ids resolved when the overlay needs them.
const entry = `
import { OverlayElement } from ${overlaySource('overlay-element.ts')};
customElements.define('sb-overlay', OverlayElement);
// The tests write the dialog's content as markup, which Trusted Types let through a policy only.
const markup = trustedTypes.createPolicy('fixture', { createHTML: (html) => html });
window.openOverlay = (html, options = {}) => {
  document.getElementById('opener').focus();
  const content = document.createElement('div');
  content.innerHTML = markup.createHTML(html);
  const element = document.createElement('sb-overlay');
  Object.assign(element, {
    body: content,
    heading: 'Rename project',
    open: true,
    ...(options.initialFocus ? { initialFocus: content.querySelector('#' + options.initialFocus) } : {}),
    ...(options.fallbackFocus
      ? { fallbackFocus: () => document.getElementById(options.fallbackFocus) }
      : {}),
  });
  element.addEventListener('overlay-close', () => element.remove());
  document.body.append(element);
};
window.ready = true;
`;

const body = `<main><p>Projects</p><button id="opener">Rename</button><button id="next-row">Next row</button></main>`;

/** What has focus: an id, the close button, `<main>` or `<body>`. */
const focused = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) return '<body>';
    if (active.hasAttribute('data-overlay-close')) return 'close';
    return active.id || `<${active.localName}>`;
  });

const open = (page: Page, html: string, options: Record<string, string> = {}): Promise<void> =>
  page.evaluate(
    ([markup, opts]) => {
      (window as unknown as { openOverlay: (h: string, o: object) => void }).openOverlay(
        markup,
        opts
      );
    },
    [html, options] as const
  );

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
];

let fixture: PolicyPage;

beforeAll(async () => {
  fixture = await serveFixture(entry, body, { trustedTypes: ['fixture'] });
}, 60_000);

afterAll(() => fixture?.close());

describe.each(engines)('OverlayElement focus in %s', (_name, type) => {
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  // A fresh page per test, so each passes alone and in any order.
  afterEach(async () => {
    await page?.close().catch(() => undefined);
  });

  const load = async (): Promise<void> => {
    page = await browser!.newPage();
    await page.goto(fixture.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  };

  it('wraps Tab and Shift+Tab at the real Tab stops when the content ends in controls Tab skips', async () => {
    await load();
    // Every element after "Save" matches a selector for focusable elements but is not a Tab stop.
    await open(
      page,
      `<input id="name" aria-label="Name"><button id="save">Save</button>
       <input type="hidden" name="owner" value="1">
       <button tabindex="-1">Skipped</button>
       <div hidden><button>Hidden</button></div>
       <div inert><button>Inert</button></div>
       <button disabled>Disabled</button>`
    );
    await page.focus('#save');
    await page.keyboard.press('Tab');
    expect(await focused(page)).toBe('close');
    await page.keyboard.press('Shift+Tab');
    expect(await focused(page)).toBe('save');
  });

  it('counts an editing host and a summary as Tab stops at the end of the dialog', async () => {
    await load();
    await open(
      page,
      `<button id="save">Save</button><details><summary id="more">More</summary>x</details>
       <div id="notes" contenteditable="true" aria-label="Notes"></div>`
    );
    await page.focus('#save');
    await page.keyboard.press('Tab');
    expect(await focused(page)).toBe('more');
    await page.keyboard.press('Tab');
    expect(await focused(page)).toBe('notes');
    await page.keyboard.press('Tab');
    expect(await focused(page)).toBe('close');
  });

  it('keeps focus on an autofocus element instead of the first control', async () => {
    await load();
    await open(
      page,
      `<button id="delete">Delete</button><button id="keep" autofocus>Keep</button>`
    );
    expect(await focused(page)).toBe('keep');
  });

  it('focuses initialFocus when it is given', async () => {
    await load();
    await open(page, `<button id="delete">Delete</button><button id="keep">Keep</button>`, {
      initialFocus: 'keep',
    });
    expect(await focused(page)).toBe('keep');
  });

  it('starts on the first Tab stop of the content, skipping a hidden input', async () => {
    await load();
    await open(
      page,
      `<input type="hidden" name="id" value="1"><input id="name" aria-label="Name">`
    );
    expect(await focused(page)).toBe('name');
  });

  it('restores focus to the opener when it is still in the document', async () => {
    await load();
    await open(page, `<button id="save">Save</button>`);
    await page.click('[data-overlay-close]');
    expect(await focused(page)).toBe('opener');
  });

  it('focuses the main landmark when the opener left the document, then drops its tabindex', async () => {
    await load();
    await open(page, `<button id="save">Save</button>`);
    await page.evaluate(() => document.getElementById('opener')!.remove());
    await page.keyboard.press('Escape');
    expect(await focused(page)).toBe('<main>');
    expect(
      await page.evaluate(() => document.querySelector('main')!.getAttribute('tabindex'))
    ).toBe('-1');
    await page.focus('#next-row');
    expect(
      await page.evaluate(() => document.querySelector('main')!.hasAttribute('tabindex'))
    ).toBe(false);
  });

  it('focuses fallbackFocus when the opener left the document', async () => {
    await load();
    await open(page, `<button id="save">Save</button>`, { fallbackFocus: 'next-row' });
    await page.evaluate(() => document.getElementById('opener')!.remove());
    await page.click('[data-overlay-close]');
    expect(await focused(page)).toBe('next-row');
  });

  it('restores focus when the overlay is removed while open', async () => {
    await load();
    await open(page, `<button id="save">Save</button>`);
    expect(await focused(page)).toBe('save');
    await page.evaluate(() => document.querySelector('sb-overlay')!.remove());
    expect(await focused(page)).toBe('opener');
  });
});
