// @vitest-environment node
//
// `<sb-toaster>` under touch input, in real engines with a touch screen: Browser Mode cannot tap. After a
// tap an engine sends compatibility mouse events with no `mouseleave` until something else is tapped, so a
// toast that took them for a hover never went away (#758). The page's clock is a fake one.
import { chromium, webkit, type Browser, type BrowserType, type Page } from '@playwright/test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';
import { overlaySource, serveFixture } from './overlay-browser.test.support.js';
import type { PolicyPage } from '../policy-page.test.support.js';

const entry = `
import { defineToaster } from ${overlaySource('toaster-element.ts')};
import { toast } from ${overlaySource('toast.ts')};
defineToaster();
window.seen = [];
document.addEventListener('mouseover', () => window.seen.push('mouseover'));
document.addEventListener('mouseout', () => window.seen.push('mouseout'));
window.toast = toast;
window.ready = true;
`;

const body = `<meta name="viewport" content="width=device-width, initial-scale=1">
<sb-toaster></sb-toaster>`;

interface Fixture {
  readonly seen: readonly string[];
  readonly toast: { success(message: string): number };
}

let fixture: PolicyPage;

beforeAll(async () => {
  fixture = await serveFixture(entry, body);
}, scaled(60_000));

afterAll(() => fixture?.close());

/** Each engine, with the mouse events it may send for a tap. WebKit sends one on macOS and none on Linux. */
const engines: readonly (readonly [string, BrowserType, readonly (readonly string[])[]])[] = [
  ['chromium', chromium, [['mouseover']]],
  ['webkit', webkit, [['mouseover'], []]],
];

describe.each(engines)('a tapped toast in %s', (_name, type, mouseEvents) => {
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    const context = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 400, height: 700 },
    });
    page = await context.newPage();
    await page.clock.install();
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  beforeEach(async () => {
    await page.goto(fixture.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
    await page.clock.pauseAt(Date.now() + 3_600_000);
  }, scaled(30_000));

  it('goes away after the grace period and its duration, with nothing else touched', async () => {
    await page.evaluate(() => (globalThis as unknown as Fixture).toast.success('Saved'));
    const toast = page.locator('[data-toast-id]');
    await page.clock.runFor(4000);
    await toast.tap();
    // The premise: a mouse event that nothing takes back.
    expect(mouseEvents).toContainEqual(
      await page.evaluate(() => (globalThis as unknown as Fixture).seen)
    );

    await page.clock.runFor(3000 + 4900);
    expect(await toast.count()).toBe(1);
    await page.clock.runFor(200);
    expect(await toast.count()).toBe(0);
  });
});
