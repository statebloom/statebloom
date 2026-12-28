// @vitest-environment node
//
// `<sb-slider>` under a strict policy, observed in real browser engines. `style-src 'self'` of
// the policy every fixture is served with (`content-security-policy.ts`) blocks every `style` attribute (static or set
// with `setAttribute`) and allows CSSOM writes. jsdom enforces no CSP, so only a real engine shows
// whether the thumb and range keep their positions. The slider source is bundled by Vite and served
// with the checked-in ui stylesheet from a loopback origin.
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
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>slider csp fixture</title>
<link rel="stylesheet" href="/styles.css">
<sb-slider id="single" label="Volume" hide-label value="70"></sb-slider>
<sb-slider id="range" label="Price" hide-label mode="range" value-lower="20" value-upper="80"></sb-slider>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-slider-csp-')), 'entry.ts');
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
  server = await servePolicyPage({ '/': fixture, '/bundle.js': code, '/styles.css': stylesheet });
}, 60_000);

afterAll(() => server?.close());

interface Geometry {
  /** The range fill's left edge and width as fractions of the track width. */
  readonly rangeStart: number;
  readonly rangeWidth: number;
  /** Each thumb's centre as a fraction of the track width, from the track's left edge. */
  readonly thumbs: number[];
}

/** Thumb and range geometry of one slider, read at the next animation frame (before paint). */
const geometry = (page: Page, id: string): Promise<Geometry> =>
  page.evaluate(async (sliderId) => {
    await new Promise((ok) => requestAnimationFrame(ok));
    const host = document.getElementById(sliderId)!;
    const track = host.querySelector('[data-slider-track]')!.getBoundingClientRect();
    const range = host.querySelector('[data-slider-track] > div')!.getBoundingClientRect();
    const fraction = (x: number): number => (x - track.left) / track.width;
    return {
      thumbs: Array.from(host.querySelectorAll('[data-slider-thumb]'), (thumb) => {
        const rect = thumb.getBoundingClientRect();
        return fraction(rect.left + rect.width / 2);
      }),
      rangeStart: fraction(range.left),
      rangeWidth: range.width / track.width,
    };
  }, id);

describe.each(engines)('sb-slider under the policy in %s', (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    page = await context.newPage();
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
    await page.waitForSelector('#range [data-thumb-index="1"]');
  }, scaled(60_000));

  // Close the page, then the context, then the browser, each independent of the others so a
  // browser that failed to launch (or a close that throws) cannot leave the process running.
  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  it('thumb and range track the value', async () => {
    const single = await geometry(page, 'single');
    const range = await geometry(page, 'range');

    expect(single.thumbs[0]).toBeCloseTo(0.7, 2);
    expect(single.rangeStart).toBeCloseTo(0, 2);
    expect(single.rangeWidth).toBeCloseTo(0.7, 2);
    expect(range.thumbs[0]).toBeCloseTo(0.2, 2);
    expect(range.thumbs[1]).toBeCloseTo(0.8, 2);
    expect(range.rangeStart).toBeCloseTo(0.2, 2);
    expect(range.rangeWidth).toBeCloseTo(0.6, 2);

    // A committed change moves the thumb and the range with it.
    await page.focus('#single [data-slider-thumb]');
    await page.keyboard.press('Home');
    const moved = await geometry(page, 'single');
    expect(await page.getAttribute('#single [data-slider-thumb]', 'aria-valuenow')).toBe('0');
    expect(moved.thumbs[0]).toBeCloseTo(0, 2);
    expect(moved.rangeWidth).toBeCloseTo(0, 2);

    await page.focus('#range [data-thumb-index="0"]');
    await page.keyboard.press('End');
    const met = await geometry(page, 'range');
    expect(met.thumbs[0]).toBeCloseTo(0.8, 2);
    expect(met.rangeStart).toBeCloseTo(0.8, 2);
    expect(met.rangeWidth).toBeCloseTo(0, 2);
  });
});
