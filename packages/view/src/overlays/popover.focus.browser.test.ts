// @vitest-environment node
//
// `PopoverElement` closes when keyboard focus leaves it, driven with real key presses: Tab past the
// content's last control, or Shift+Tab from the trigger, closes the panel, while moving between the
// trigger and the content keeps it open. Escape still closes it when the focused element is gone
// (a click on the content's text leaves focus on `<body>`). jsdom has no sequential focus
// navigation, so only a real engine shows these. WebKit is left out of the keyboard cases: its Tab
// skips buttons unless the platform's full keyboard access is on.
//
// The mouse cases put the popover inside `<main tabindex="-1">` and run in WebKit too. A click on
// something inside that takes no focus moves focus to that focusable ancestor: the content's text in
// every engine, and in Safari any button, since macOS WebKit does not focus a clicked button. The
// cases reproduce that with the text, and with `main.focus()` for the button, because Playwright's
// WebKit on Linux focuses a clicked button as Chromium does.
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';
import { overlaySource, serveFixture } from './overlay-browser.test.support.js';
import type { PolicyPage } from '../policy-page.test.support.js';

const entry = `
import { PopoverElement } from ${overlaySource('popover.ts')};
customElements.define('sb-popover', PopoverElement);
window.ready = true;
`;

const body = `<button id="before">Before</button>
<sb-popover>
  <button id="share" data-popover-trigger>Share</button>
  <div id="panel" data-popover-content><p id="text">Anyone with the link can view.</p>
    <button id="copy">Copy link</button><a id="email" href="#email">Email</a></div>
</sb-popover>
<button id="after">Due date</button>`;

const bodyInMain = `<main id="main" tabindex="-1">${body}</main>`;

const focused = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const active = document.activeElement;
    return active === null || active === document.body ? '<body>' : active.id;
  });

const isOpen = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.getElementById('share')!.getAttribute('aria-expanded') === 'true');

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
];

let fixture: PolicyPage;
let fixtureInMain: PolicyPage;

beforeAll(async () => {
  [fixture, fixtureInMain] = await Promise.all([
    serveFixture(entry, body),
    serveFixture(entry, bodyInMain),
  ]);
}, 60_000);

afterAll(async () => {
  await fixture?.close();
  await fixtureInMain?.close();
});

describe.each(engines)('PopoverElement focus leaving in %s', (_name, type) => {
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

  /** A fresh page with the popover opened from the keyboard: focus is on "Copy link". */
  const openFromKeyboard = async (): Promise<void> => {
    page = await browser!.newPage();
    await page.goto(fixture.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
    await page.focus('#share');
    await page.keyboard.press('Enter');
    // A `popovertarget` trigger opens through the popover's `toggle` event, a task after the key.
    await page.waitForFunction(() => document.activeElement?.id === 'copy');
    expect(await isOpen(page)).toBe(true);
  };

  it('stays open while Tab moves inside the content and back to the trigger', async () => {
    await openFromKeyboard();
    await page.keyboard.press('Tab');
    expect(await focused(page)).toBe('email');
    expect(await isOpen(page)).toBe(true);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    expect(await focused(page)).toBe('share');
    expect(await isOpen(page)).toBe(true);
  });

  it('closes when Tab moves focus past the content to the next control', async () => {
    await openFromKeyboard();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    expect(await focused(page)).toBe('after');
    expect(await isOpen(page)).toBe(false);
    expect(await page.locator('#panel').isVisible()).toBe(false);
  });

  it('closes when Shift+Tab moves focus from the trigger to the control before it', async () => {
    await openFromKeyboard();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    expect(await focused(page)).toBe('before');
    expect(await isOpen(page)).toBe(false);
  });

  it('closes on Escape and returns focus to the trigger after a click on the content text', async () => {
    await openFromKeyboard();
    await page.click('#text');
    expect(await focused(page)).toBe('<body>');
    expect(await isOpen(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => page.locator('#panel').isVisible()).toBe(false);
    expect(await isOpen(page)).toBe(false);
    expect(await focused(page)).toBe('share');
  });
});

describe.each([...engines, ['webkit', webkit] as const])(
  'PopoverElement inside a focusable ancestor, with the mouse, in %s',
  (_name, type) => {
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

    /** A fresh page with the popover opened by a click on its trigger. */
    const openWithMouse = async (): Promise<void> => {
      page = await browser!.newPage();
      await page.goto(fixtureInMain.url);
      await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
      await page.click('#share');
      await page.waitForFunction(
        () => document.getElementById('share')!.getAttribute('aria-expanded') === 'true'
      );
    };

    it('stays open when a press on a button hands focus to the ancestor, and the button runs', async () => {
      await openWithMouse();
      await page.evaluate(() => {
        document.getElementById('copy')!.addEventListener('click', () => {
          document.getElementById('copy')!.dataset.clicked = 'yes';
        });
        // What Safari does on a mousedown on "Copy link".
        document.getElementById('main')!.focus();
      });
      expect(await focused(page)).toBe('main');
      expect(await isOpen(page)).toBe(true);
      await page.click('#copy');
      expect(await page.getAttribute('#copy', 'data-clicked')).toBe('yes');
      expect(await isOpen(page)).toBe(true);
    });

    it('stays open after a click on the content text, and Escape then closes it', async () => {
      await openWithMouse();
      await page.click('#text');
      expect(await focused(page)).toBe('main');
      expect(await isOpen(page)).toBe(true);
      await page.keyboard.press('Escape');
      await expect.poll(() => page.locator('#panel').isVisible()).toBe(false);
      expect(await isOpen(page)).toBe(false);
      expect(await focused(page)).toBe('share');
    });

    it('closes on a click outside it', async () => {
      await openWithMouse();
      await page.click('#after');
      expect(await isOpen(page)).toBe(false);
    });
  }
);
