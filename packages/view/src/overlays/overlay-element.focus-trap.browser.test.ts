// @vitest-environment node
//
// The modal trap's visibility filter under real key presses: Tab and Shift+Tab skip controls that
// are `visibility: hidden`, `display: none` or `inert`, themselves or through an ancestor, and wrap.
// jsdom has no layout and no `checkVisibility()`, so only a real engine shows this. The trap claims
// every Tab (#232), so WebKit reaches buttons here even with the platform's full keyboard access off.
import { chromium, webkit, type Browser, type BrowserType, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';
import { overlaySource, serveFixture, type FixtureServer } from './overlay-browser.test.support.js';

const entry = `
import { OverlayElement } from ${overlaySource('overlay-element.ts')};
customElements.define('sb-overlay', OverlayElement);
window.openOverlay = (html) => {
  const content = document.createElement('div');
  content.innerHTML = html;
  const element = document.createElement('sb-overlay');
  Object.assign(element, { body: content, heading: 'Rename project', open: true });
  element.addEventListener('overlay-close', () => element.remove());
  document.body.append(element);
};
window.claimed = [];
window.addEventListener('keydown', (event) => {
  if (event.key === 'Tab') window.claimed.push(event.defaultPrevented);
});
window.ready = true;
`;

const body = `<button id="before">Before</button>`;

// Between the two real stops, every way a control can stop being one.
const CONTENT = `
<button id="first">First</button>
<button style="visibility: hidden">Invisible</button>
<button style="display: none">Undisplayed</button>
<button inert>Inert</button>
<div style="visibility: hidden"><button>In invisible</button></div>
<div style="display: none"><button>In undisplayed</button></div>
<div inert><button>In inert</button></div>
<div hidden><button>In hidden</button></div>
<button id="last">Last</button>`;

/** What has focus: an id, `close`, `content`, or the tag and text of anything else. */
const focused = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) return '<body>';
    if (active.hasAttribute('data-overlay-close')) return 'close';
    if (active.hasAttribute('data-overlay-content')) return 'content';
    return active.id || `<${active.localName}> ${active.textContent ?? ''}`;
  });

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['webkit', webkit],
];

let fixture: FixtureServer;

beforeAll(async () => {
  fixture = await serveFixture(entry, body);
}, 60_000);

afterAll(() => {
  fixture?.close();
});

describe.each(engines)('OverlayElement focus trap in %s', (_name, type) => {
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  afterEach(async () => {
    await page?.close().catch(() => undefined);
  });

  it.each([
    ['Tab', ['last', 'close', 'content', 'first', 'last']],
    ['Shift+Tab', ['content', 'close', 'last', 'first', 'content']],
  ])('%s skips hidden, undisplayed and inert controls and wraps', async (key, expected) => {
    page = await browser!.newPage();
    await page.goto(fixture.url);
    await page.waitForFunction('window.ready === true');
    await page.evaluate((markup) => {
      // A global the fixture's entry script defines, which the DOM types cannot know.
      const harness = window as unknown as { openOverlay: (html: string) => void };
      harness.openOverlay(markup);
    }, CONTENT);
    await page.focus('#first');

    const visited: string[] = [];
    for (let press = 0; press < expected.length; press += 1) {
      await page.keyboard.press(key);
      visited.push(await focused(page));
    }

    expect(visited).toEqual(expected);
    // The trap moved focus on every press, not only at the ends.
    expect(await page.evaluate('window.claimed')).toEqual(expected.map(() => true));
  });
});
