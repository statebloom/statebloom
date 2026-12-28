// @vitest-environment node
//
// `<sb-slider>` pointer targets and touch dragging in a real engine. jsdom does no layout and has no
// `touch-action`, so only a browser shows that a finger drag keeps its `pointermove`s instead of
// being claimed as a page pan, and how large the pressable area is. The slider source is bundled by
// Vite and served with the checked-in ui stylesheet from a loopback origin. Touch input is sent
// through the DevTools protocol, so the touch tests run in Chromium only.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type BrowserType,
  type CDPSession,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const sliderPath = resolve(here, 'slider.ts');
const stylesheet = readFileSync(resolve(here, '../styles.css'), 'utf8');

const entry = `
import { defineSlider } from ${JSON.stringify(sliderPath)};
defineSlider();
window.cancelled = 0;
document.addEventListener('pointercancel', () => { window.cancelled += 1; }, true);
window.ready = true;
`;

// The page overflows both ways, so a touch the browser treats as a pan has somewhere to scroll.
const css = `
body { margin: 0; }
#page { width: 2400px; height: 2400px; padding: 80px 40px; }
#gap { height: 80px; }
sb-slider { width: 400px; }
`;

const fixture = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>slider touch fixture</title>
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/fixture.css">
<body>
<div id="page">
<sb-slider id="single" label="Volume" hide-label value="20"></sb-slider>
<div id="gap"></div>
<sb-slider id="range" label="Price" hide-label mode="range" value-lower="20" value-upper="80"></sb-slider>
</div>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-slider-touch-')), 'entry.ts');
  writeFileSync(entryFile, entry);
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: here,
    build: { write: false, target: 'esnext', minify: false, rollupOptions: { input: entryFile } },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
    'output' in r ? r.output : []
  );
  const chunk = outputs.find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  return chunk.code;
}

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

let server: PolicyPage;

beforeAll(async () => {
  const code = await bundle();
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': code,
    '/styles.css': stylesheet,
    '/fixture.css': css,
  });
}, 60_000);

afterAll(() => server?.close());

interface Box {
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

const box = (page: Page, selector: string): Promise<Box> =>
  page.evaluate((sel) => {
    const rect = document.querySelector(sel)!.getBoundingClientRect();
    return { height: rect.height, left: rect.left, top: rect.top, width: rect.width };
  }, selector);

const valueNow = async (page: Page, selector: string): Promise<number> =>
  Number(await page.getAttribute(selector, 'aria-valuenow'));

describe.each(engines)('sb-slider pointer target in %s', (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext({ viewport: { width: 700, height: 500 } });
    page = await context.newPage();
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
    await page.waitForSelector('#range [data-thumb-index="1"]');
  }, scaled(60_000));

  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  it('measures at least 24px on each thumb', async () => {
    for (const selector of ['#single [data-slider-thumb]', '#range [data-thumb-index="0"]']) {
      const thumb = await box(page, selector);
      expect(thumb.width).toBeGreaterThanOrEqual(24);
      expect(thumb.height).toBeGreaterThanOrEqual(24);
    }
  });

  it('presses the track from 11px above and below its centre, and not from 14px', async () => {
    const track = await box(page, '#single [data-slider-track]');
    const midY = track.top + track.height / 2;
    const x = track.left + track.width * 0.8;
    const hit = (y: number): Promise<boolean> =>
      page.evaluate(
        ([px, py]) => {
          const found = document.elementFromPoint(px!, py!);
          return Boolean(found?.closest('#single [data-slider-track]'));
        },
        [x, y]
      );
    expect(await hit(midY - 11)).toBe(true);
    expect(await hit(midY + 11)).toBe(true);
    expect(await hit(midY - 14)).toBe(false);
    expect(await hit(midY + 14)).toBe(false);

    // A press in the band above the 8px track moves the value, as one on the track does.
    await page.mouse.click(x, midY - 10);
    expect(await valueNow(page, '#single [data-slider-thumb]')).toBeGreaterThan(70);
  });
});

describe('sb-slider touch drag in chromium', () => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;
  let cdp: CDPSession;

  beforeAll(async () => {
    browser = await chromium.launch();
    context = await browser.newContext({
      hasTouch: true,
      isMobile: false,
      viewport: { width: 700, height: 500 },
    });
    page = await context.newPage();
    cdp = await context.newCDPSession(page);
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
    await page.waitForSelector('#range [data-thumb-index="1"]');
  }, scaled(60_000));

  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  /** One finger: down at `from`, moves through `steps` points to `to`, up. */
  async function swipe(
    from: { x: number; y: number },
    to: { x: number; y: number },
    steps: number
  ): Promise<void> {
    const point = (t: number): { x: number; y: number } => ({
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t,
    });
    await cdp.send('Input.dispatchTouchEvent', { touchPoints: [point(0)], type: 'touchStart' });
    for (let step = 1; step <= steps; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        touchPoints: [point(step / steps)],
        type: 'touchMove',
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { touchPoints: [], type: 'touchEnd' });
  }

  const cancelled = (): Promise<number> =>
    page.evaluate(() => (globalThis as unknown as { cancelled: number }).cancelled);

  it('keeps a slightly diagonal drag along the track instead of cancelling it as a page pan', async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    const track = await box(page, '#single [data-slider-track]');
    const thumb = await box(page, '#single [data-slider-thumb]');
    const y = track.top + track.height / 2;
    await swipe(
      { x: thumb.left + thumb.width / 2, y },
      { x: track.left + track.width * 0.9, y: y + 10 },
      20
    );
    expect(await cancelled()).toBe(0);
    expect(await valueNow(page, '#single [data-slider-thumb]')).toBeGreaterThan(85);
    expect(await page.evaluate(() => window.scrollX)).toBe(0);
  });

  it('drags a range thumb by touch', async () => {
    const track = await box(page, '#range [data-slider-track]');
    const thumb = await box(page, '#range [data-thumb-index="0"]');
    const y = track.top + track.height / 2;
    await swipe(
      { x: thumb.left + thumb.width / 2, y },
      { x: track.left + track.width * 0.5, y: y - 6 },
      20
    );
    expect(await cancelled()).toBe(0);
    expect(await valueNow(page, '#range [data-thumb-index="0"]')).toBeGreaterThan(45);
    expect(await valueNow(page, '#range [data-thumb-index="1"]')).toBe(80);
  });

  it('ignores a second finger while the first one drags', async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    const track = await box(page, '#single [data-slider-track]');
    const at = (ratio: number, id: number) => ({
      id,
      x: track.left + track.width * ratio,
      y: track.top + track.height / 2,
    });
    const touch = (type: 'touchEnd' | 'touchMove' | 'touchStart', ...points: object[]) =>
      cdp.send('Input.dispatchTouchEvent', {
        touchPoints: points as { x: number; y: number }[],
        type,
      });
    const value = (): Promise<number> => valueNow(page, '#single [data-slider-thumb]');
    await page.$eval('#single', (el) => {
      const seen: number[] = [];
      Object.assign(globalThis, { seen });
      el.addEventListener('input', () => seen.push((el as HTMLElement & { value: number }).value));
    });
    // Chromium delivers a move with the next frame, so each value is waited for.
    await touch('touchStart', at(0.3, 1));
    await touch('touchMove', at(0.4, 1));
    await expect.poll(value).toBe(40);
    await touch('touchStart', at(0.4, 1), at(0.8, 2));
    await touch('touchMove', at(0.4, 1), at(0.9, 2));
    await touch('touchMove', at(0.5, 1), at(0.9, 2));
    await expect.poll(value).toBe(50);
    await touch('touchEnd');
    const seen = await page.evaluate(() => (globalThis as unknown as { seen: number[] }).seen);
    expect(Math.max(...seen)).toBe(50);
  });

  it('still lets a vertical swipe that starts on the track scroll the page', async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    const before = await valueNow(page, '#single [data-slider-thumb]');
    const track = await box(page, '#single [data-slider-track]');
    const x = track.left + track.width * 0.3;
    const y = track.top + track.height / 2;
    await swipe({ x, y: y + 150 }, { x, y }, 1);
    await swipe({ x, y }, { x, y: y - 120 }, 12);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    expect(await valueNow(page, '#single [data-slider-thumb]')).toBe(before);
  });
});
