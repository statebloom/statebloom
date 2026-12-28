// @vitest-environment node
//
// The modal scroll lock keeps the page still: with a classic scrollbar showing, opening and closing
// overlays (nested ones included) moves no in-flow, sticky or fixed content, and the root's inline
// styles come back exactly as the author left them. jsdom has no layout and no scrollbar, so only a
// real engine shows the shift. Chromium only: headless Chromium hides scrollbars unless its
// `--hide-scrollbars` default is dropped, which gives a 15px classic scrollbar on every platform.
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';
import { overlaySource, serveFixture } from './overlay-browser.test.support.js';
import type { PolicyPage } from '../policy-page.test.support.js';

const entry = `
import { OverlayElement } from ${overlaySource('overlay-element.ts')};
customElements.define('sb-overlay', OverlayElement);
window.openOverlay = () => {
  const element = document.createElement('sb-overlay');
  Object.assign(element, { body: 'Text', heading: 'Locked', open: true });
  element.addEventListener('overlay-close', () => element.remove());
  document.body.append(element);
  return element;
};
window.closeOverlay = () => {
  const open = document.querySelectorAll('sb-overlay');
  open[open.length - 1].querySelector('[data-overlay-close]').click();
};
const box = (id) => {
  const rect = document.getElementById(id).getBoundingClientRect();
  return [rect.left, rect.right, rect.top].join(',');
};
window.layout = () => ({
  scrollbar: window.innerWidth - document.documentElement.clientWidth,
  flow: box('flow'),
  sticky: box('sticky'),
  fixed: box('fixed'),
  root: document.documentElement.getAttribute('style') ?? '',
});
window.ready = true;
`;

const css = `
body { margin: 0; }
#flow { height: 40px; margin-inline-start: auto; width: 50%; }
#sticky { position: sticky; top: 0; height: 20px; }
#fixed { position: fixed; top: 100px; right: 0; width: 120px; height: 20px; }
#tall { height: 3000px; }
`;

const body = `<div id="flow"></div><div id="sticky"></div><div id="fixed"></div><div id="tall"></div>`;

interface Layout {
  fixed: string;
  flow: string;
  root: string;
  scrollbar: number;
  sticky: string;
}

interface LockPage {
  closeOverlay: () => void;
  layout: () => Layout;
  openOverlay: () => void;
}

const layout = (page: Page): Promise<Layout> =>
  page.evaluate(() => (globalThis as unknown as LockPage).layout());

const openOverlay = (page: Page): Promise<void> =>
  page.evaluate(() => {
    (globalThis as unknown as LockPage).openOverlay();
  });

const closeOverlay = (page: Page): Promise<void> =>
  page.evaluate(() => {
    (globalThis as unknown as LockPage).closeOverlay();
  });

/** Where the content sits, without the root's inline style. */
const boxes = ({ fixed, flow, sticky }: Layout): Omit<Layout, 'root' | 'scrollbar'> => ({
  fixed,
  flow,
  sticky,
});

let fixture: PolicyPage;

beforeAll(async () => {
  fixture = await serveFixture(entry, body, { css });
}, 60_000);

afterAll(() => fixture?.close());

describe('OverlayElement scroll lock with a classic scrollbar in chromium', () => {
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  afterEach(async () => {
    await page?.close().catch(() => undefined);
  });

  const load = async (rootStyle = ''): Promise<void> => {
    page = await browser!.newPage({ viewport: { width: 800, height: 600 } });
    await page.goto(fixture.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
    await page.evaluate((style) => {
      document.documentElement.style.cssText = style;
    }, rootStyle);
  };

  it('moves no in-flow, sticky or fixed content while overlays open and close', async () => {
    await load();
    const before = await layout(page);
    // The precondition: the page shows a scrollbar that takes space.
    expect(before.scrollbar).toBeGreaterThan(0);

    await openOverlay(page);
    const open = await layout(page);
    expect(open.scrollbar).toBe(0); // the lock is on
    expect(boxes(open)).toEqual(boxes(before));

    await openOverlay(page);
    expect(boxes(await layout(page))).toEqual(boxes(before));
    await closeOverlay(page);
    const inner = await layout(page);
    expect(inner.scrollbar).toBe(0); // the outer overlay still holds the lock
    expect(boxes(inner)).toEqual(boxes(before));

    await closeOverlay(page);
    const after = await layout(page);
    expect(after).toEqual(before);
  });

  it('restores the author inline root style exactly on unlock', async () => {
    await load('scrollbar-gutter: auto; color: black;');
    const before = await layout(page);
    await openOverlay(page);
    await closeOverlay(page);
    expect((await layout(page)).root).toBe(before.root);
  });

  it('writes no gutter when the page has no scrollbar', async () => {
    await load();
    await page.evaluate(() => document.getElementById('tall')!.remove());
    const before = await layout(page);
    expect(before.scrollbar).toBe(0);
    await openOverlay(page);
    expect(boxes(await layout(page))).toEqual(boxes(before));
    await closeOverlay(page);
  });
});
