// @vitest-environment node
//
// The documented markup of the popover and the menus (`native-popups.test.support.ts`): with scripts off the
// browser opens and closes it through `popover` and `popovertarget`; with scripts on, the element does, once
// for each press, also where the browser has no `command` attribute. Each page puts the markup in a
// form, which no trigger may submit.
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { preUpgradeCss } from '../pre-upgrade.js';
import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';
import { DOCUMENTED } from './native-popups.test.support.js';
import { overlaySource, serveFixture } from './overlay-browser.test.support.js';
import type { PolicyPage } from '../policy-page.test.support.js';

const DOCUMENTS = Object.keys(DOCUMENTED) as (keyof typeof DOCUMENTED)[];

const inForm = (markup: string): string =>
  `<form action="/submitted"><input id="before" aria-label="Before">${markup}</form>`;

// The elements are defined when the page calls `define()`, so a test can act before that.
const entry = `
import { definePopover } from ${overlaySource('popover.ts')};
import { defineMenu } from ${overlaySource('menu.ts')};
import { defineMenubar } from ${overlaySource('menubar.ts')};
import { defineContextMenu } from ${overlaySource('context-menu.ts')};
window.define = () => { definePopover(); defineMenu(); defineMenubar(); defineContextMenu(); };
window.ready = true;
`;

type FixtureWindow = Window & { define: () => void; ready?: boolean };

const engines = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
] as const;

const fixtures = new Map<string, PolicyPage>();

beforeAll(async () => {
  await Promise.all(
    DOCUMENTS.map(async (name) => {
      const css = preUpgradeCss();
      fixtures.set(name, await serveFixture(entry, inForm(DOCUMENTED[name]), { css }));
    })
  );
}, scaled(60_000));

afterAll(async () => {
  for (const fixture of fixtures.values()) await fixture.close();
});

/** The popup of the page's first trigger, and that trigger. */
const parts = (page: Page) => ({
  popup: page.locator('[popover]').first(),
  trigger: page
    .locator('sb-popover, sb-menu, sb-menubar, sb-context-menu')
    .locator('button')
    .first(),
});

describe.each(engines)('documented popups in %s', (_name, type) => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close();
  });

  /** Runs `test` on the page of `name` with its scripts run and its elements not defined yet. */
  async function onPage(
    name: string,
    { commands = true, scripts = true },
    test: (page: Page) => Promise<void>
  ): Promise<void> {
    const context = await browser.newContext({ javaScriptEnabled: scripts });
    try {
      const page = await context.newPage();
      if (!commands) {
        await page.addInitScript(() => {
          Reflect.deleteProperty(HTMLButtonElement.prototype, 'command');
        });
      }
      await page.goto(fixtures.get(name)!.url);
      if (scripts) {
        await page.waitForFunction(() => (window as unknown as FixtureWindow).ready === true);
      }
      await test(page);
      expect(page.url()).not.toContain('submitted');
    } finally {
      await context.close();
    }
  }

  const define = (page: Page): Promise<void> =>
    page.evaluate(() => (window as unknown as FixtureWindow).define());

  /** Two frames and a task, in which a second toggle would have come. */
  const settle = (page: Page): Promise<void> =>
    page.evaluate(
      () =>
        new Promise<void>((done) => {
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)));
        })
    );

  it.each(DOCUMENTS)('%s opens and closes with scripts off, and its links work', async (name) => {
    await onPage(name, { scripts: false }, async (page) => {
      const { popup, trigger } = parts(page);
      expect(await popup.isVisible()).toBe(false);
      await trigger.click();
      await expect.poll(() => popup.isVisible()).toBe(true);
      await trigger.click();
      await expect.poll(() => popup.isVisible()).toBe(false);
      await trigger.press('Enter');
      await expect.poll(() => popup.isVisible()).toBe(true);
      await page.keyboard.press('Escape');
      await expect.poll(() => popup.isVisible()).toBe(false);
      await trigger.click();
      const link = popup.locator('a').first();
      const href = (await link.getAttribute('href'))!;
      await link.click();
      await expect.poll(() => new URL(page.url()).pathname).toBe(href);
    });
  });

  describe.each([
    ['with', true],
    ['without', false],
  ])('%s invoker command support', (_support, commands) => {
    it.each(DOCUMENTS)('%s toggles once for each press', async (name) => {
      await onPage(name, { commands }, async (page) => {
        await define(page);
        const { popup, trigger } = parts(page);
        expect(await popup.isVisible()).toBe(false);
        for (const open of [true, false, true, false]) {
          await trigger.click();
          await settle(page);
          expect(await popup.isVisible()).toBe(open);
          expect(await trigger.getAttribute('aria-expanded')).toBe(String(open));
        }
        for (const open of [true, false]) {
          // Assistive technology, and `click()` from a script.
          await trigger.evaluate((button: HTMLElement) => button.click());
          await settle(page);
          expect(await popup.isVisible()).toBe(open);
        }
        await trigger.press('Enter');
        await settle(page);
        expect(await popup.isVisible()).toBe(true);
        await page.keyboard.press('Escape');
        await expect.poll(() => popup.isVisible()).toBe(false);
        await trigger.press('Enter');
        await settle(page);
        expect(await popup.isVisible()).toBe(true);
      });
    });

    it.each(DOCUMENTS)('%s stays open when its element is defined, then closes', async (name) => {
      await onPage(name, { commands }, async (page) => {
        const { popup, trigger } = parts(page);
        await trigger.click();
        await expect.poll(() => popup.isVisible()).toBe(true);
        const item = popup.locator('a').first();
        await item.focus();
        await define(page);
        await settle(page);
        expect(await popup.isVisible()).toBe(true);
        expect(await trigger.getAttribute('aria-expanded')).toBe('true');
        await expect.poll(() => item.evaluate((e) => e === document.activeElement)).toBe(true);
        // Beside the trigger, where the element puts it.
        await expect
          .poll(async () => {
            const [box, button] = [await popup.boundingBox(), await trigger.boundingBox()];
            return Math.abs(box!.y - (button!.y + button!.height)) < 20;
          })
          .toBe(true);
        await trigger.click();
        await settle(page);
        expect(await popup.isVisible()).toBe(false);
        expect(await trigger.getAttribute('aria-expanded')).toBe('false');
      });
    });
  });

  it.each(DOCUMENTS)('%s closes when defined after the user has gone on', async (name) => {
    await onPage(name, {}, async (page) => {
      const { popup, trigger } = parts(page);
      await trigger.click();
      await expect.poll(() => popup.isVisible()).toBe(true);
      await page.locator('#before').focus();
      await define(page);
      await settle(page);
      expect(await popup.isVisible()).toBe(false);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('before');
      await trigger.click();
      await settle(page);
      expect(await popup.isVisible()).toBe(true);
    });
  });
});

describe('a disabled item that is a link', () => {
  it(
    'goes nowhere on a click',
    async () => {
      const fixture = await serveFixture(
        entry,
        `<sb-menu><button type="button" data-menu-trigger>Plan</button><div data-menu-content>
        <a href="/gone" aria-disabled="true" data-menu-item>Settings</a></div></sb-menu>`
      );
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage();
        await page.goto(fixture.url);
        await page.waitForFunction(() => (window as unknown as FixtureWindow).ready === true);
        await page.evaluate(() => (window as unknown as FixtureWindow).define());
        await page.click('button');
        // Playwright waits for a control that is not disabled, so a plain press at its place.
        const box = (await page.locator('a').boundingBox())!;
        await page.mouse.click(box.x + 5, box.y + 5);
        await page.waitForTimeout(100);
        expect(page.url()).toBe(fixture.url);
      } finally {
        await browser.close();
        await fixture.close();
      }
    },
    scaled(60_000)
  );
});
