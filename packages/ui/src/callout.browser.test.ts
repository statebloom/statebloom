// @vitest-environment node
//
// How `<sb-callout>` looks, in three engines, written as HTML on a page with `styles.css`, the
// Catppuccin themes and the page policy: the contrast of its text and glyphs in all eight themes,
// that the five tones differ without colour, and that long words and two buttons fit a narrow page
// with large, spaced text in both directions.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContextOptions,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PAGE_POLICY } from '@statebloom/view/content-security-policy';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

vi.setConfig({ testTimeout: scaled(60_000) });

const here = dirname(fileURLToPath(import.meta.url));

const TONES = ['neutral', 'info', 'success', 'warning', 'destructive'];
const THEMES = [
  'light',
  'dark',
  'high-contrast',
  'dark-high-contrast',
  'latte',
  'frappe',
  'macchiato',
  'mocha',
];
const WORD = 'Donaudampfschifffahrtsgesellschaftskapitaensmuetzenband';

const entry = `
import { defineCallout } from ${JSON.stringify(resolve(here, 'callout.ts'))};
import { button } from ${JSON.stringify(resolve(here, 'button.ts'))};
import { render } from ${JSON.stringify(resolve(here, '../node_modules/@statebloom/view/dist/index.js'))};
defineCallout();
for (const el of document.querySelectorAll('[data-two]')) {
  const actions = document.createElement('div');
  actions.className = 'contents';
  render([button({ size: 'sm' }, 'Update payment'), button({ size: 'sm', variant: 'outline' }, 'Remind me later')], actions);
  el.action = actions;
}
window.ready = true;
`;

/** A page of `body`, with the text a user can set on it: size and WCAG 1.4.12 spacing. */
const pageOf = (body: string, attributes = ''): string =>
  `<!doctype html><html lang="en" ${attributes}><meta charset="utf-8"><title>callouts</title>
<meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/catppuccin.css">
<link rel="stylesheet" href="/page.css">
<main>${body}</main>
<script type="module" src="/bundle.js"></script>`;

const pageCss = `
body { margin: 0; padding: 8px; background: var(--sb-app-bg); color: var(--sb-app-fg); }
main { display: flex; flex-direction: column; gap: 8px; }
.large { font-size: 200%; }
.large * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
.large p { margin-bottom: 2em !important; }
.wide * { letter-spacing: 0.5em !important; }
`;

/** The same words in each tone, so that only the tone can tell them apart. */
const tones = TONES.map(
  (tone) =>
    `<sb-callout id="${tone}" tone="${tone}" heading="Title" description="Some text." dismissible></sb-callout>`
).join('');

const narrow = `<sb-callout tone="warning" data-two dismissible heading="${WORD}" description="${WORD}"></sb-callout>`;

let server: PolicyPage;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-callout-'));
  let code: string;
  try {
    const input = join(dir, 'entry.js');
    writeFileSync(input, entry);
    const result = await build({
      build: { minify: false, rollupOptions: { input }, target: 'esnext', write: false },
      configFile: false,
      envFile: false,
      logLevel: 'silent',
      root: here,
    });
    const chunk = [result]
      .flat()
      .flatMap((r) => ('output' in r ? r.output : []))
      .find((o) => o.type === 'chunk' && o.isEntry);
    if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
    code = chunk.code;
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
  server = await servePolicyPage(
    {
      '/': pageOf(tones),
      '/pictures': pageOf(tones),
      '/narrow': pageOf(narrow, 'class="large"'),
      '/narrow-rtl': pageOf(narrow, 'class="large" dir="rtl"'),
      // Wider letters than any system font, so that the room a button needs does not depend on the fonts
      // of the machine.
      '/narrow-wide': pageOf(narrow, 'class="large wide"'),
      '/long': pageOf(
        `<sb-callout dismissible heading="Title" description="${'Some text. '.repeat(40)}"></sb-callout>`
      ),
      '/bundle.js': code,
      '/page.css': pageCss,
      '/styles.css': readFileSync(resolve(here, '../styles.css')),
      '/catppuccin.css': readFileSync(resolve(here, '../themes/catppuccin.css')),
    },
    // Playwright takes a screenshot with a style of its own in the page.
    { policy: (path) => (path === '/pictures' ? undefined : PAGE_POLICY) }
  );
}, scaled(60_000));

afterAll(async () => {
  await server?.close();
});

/** What a screenshot of each tone's `selector` looks like, without its colour. */
async function grey(page: Page, selector: (tone: string) => string): Promise<string[]> {
  await page.evaluate(() => (document.documentElement.style.filter = 'grayscale(1)'));
  const pictures: string[] = [];
  for (const tone of TONES) {
    pictures.push((await page.locator(selector(tone)).screenshot()).toString('base64'));
  }
  return pictures;
}

/** For each tone: the lowest contrast of its text, and of its glyphs, against its own background. */
const contrasts = (tones: readonly string[]) => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const luminance = (colour: string): number => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = colour;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ratio = (a: string, b: string): number => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light! + 0.05) / (dark! + 0.05);
  };
  return tones.map((tone) => {
    const box = document.querySelector(`#${tone} [data-tone]`)!;
    const background = getComputedStyle(box).backgroundColor;
    const against = (selector: string) =>
      Math.min(
        ...[...box.querySelectorAll(selector)].map((el) =>
          ratio(getComputedStyle(el).color, background)
        )
      );
    return {
      tone,
      text: against('[data-callout-text]:not(span)'),
      glyph: against('svg'),
    };
  });
};

describe.each<[string, BrowserType]>([
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
])('%s', (engine, type) => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(async () => {
    await browser?.close();
  });

  async function open(path = '/', options: BrowserContextOptions = {}): Promise<Page> {
    const context = await browser.newContext({ viewport: { width: 600, height: 700 }, ...options });
    const page = await context.newPage();
    await page.goto(server.url + path.slice(1));
    await expect.poll(() => page.evaluate('window.ready === true').catch(() => false)).toBe(true);
    return page;
  }

  it('reaches 4.5:1 with its text and 3:1 with its glyphs in all eight themes', async () => {
    const page = await open('/', { reducedMotion: 'reduce' });
    const low: string[] = [];
    for (const theme of THEMES) {
      await page.evaluate((name) => (document.documentElement.dataset.theme = name), theme);
      // The close button's colour has a transition.
      await page.evaluate(() =>
        Promise.all(document.getAnimations().map((animation) => animation.finished))
      );
      for (const { glyph, text, tone } of await page.evaluate(contrasts, TONES)) {
        if (!(text >= 4.5)) low.push(`${theme} ${tone} text ${text.toFixed(2)}`);
        if (!(glyph >= 3)) low.push(`${theme} ${tone} glyph ${glyph.toFixed(2)}`);
      }
    }
    expect(low).toEqual([]);
    await page.context().close();
  });

  it('tells the five tones apart without colour', async () => {
    const page = await open('/pictures');
    const glyphs = await grey(page, (tone) => `#${tone} [data-tone] > svg`);
    expect(new Set(glyphs).size).toBe(TONES.length);
    await page.context().close();
  });

  it('tells the five tones apart in print', async () => {
    const page = await open('/pictures');
    await page.emulateMedia({ media: 'print' });
    const printed = await grey(page, (tone) => `#${tone} [data-tone]`);
    expect(new Set(printed).size).toBe(TONES.length);
    // Nothing to press on paper.
    expect(await page.locator('button:visible').count()).toBe(0);
    await page.context().close();
  });

  // Playwright's WebKit keeps the colours of the page.
  it.skipIf(engine === 'webkit')('tells the five tones apart in forced colors', async () => {
    const page = await open('/pictures', { forcedColors: 'active' });
    const forced = await grey(page, (tone) => `#${tone} [data-tone]`);
    expect(new Set(forced).size).toBe(TONES.length);
    await page.context().close();
  });

  it('keeps a long text between the glyph and the close button where there is room', async () => {
    const page = await open('/long');
    const [glyph, column, close] = await Promise.all(
      ['[data-tone] > svg', '[data-tone] > div', '[data-tone] > button'].map(
        async (selector) => (await page.locator(selector).boundingBox())!
      )
    );
    expect(column!.x).toBeGreaterThan(glyph!.x + glyph!.width);
    expect(column!.x + column!.width).toBeLessThan(close!.x);
    expect(column!.y).toBeLessThan(glyph!.y + glyph!.height);
    await page.context().close();
  });

  it.each(['/narrow', '/narrow-rtl', '/narrow-wide'])(
    'fits a long word and two buttons at 320 px with large, spaced text (%s)',
    async (path) => {
      const page = await open(path, { viewport: { width: 320, height: 700 } });
      const measured = await page.evaluate(() => {
        const box = document.querySelector('[data-tone]')!.getBoundingClientRect();
        const outside = [...document.querySelectorAll(String.raw`[data-tone] *:not(.sb\:sr-only)`)]
          // A `display: contents` wrapper has no box.
          .filter((el) => el.getClientRects().length > 0)
          .map((el) => el.getBoundingClientRect())
          .filter((rect) => rect.left < box.left - 0.5 || rect.right > box.right + 0.5);
        const clipped = [...document.querySelectorAll('[data-tone] :is(div, button)')].filter(
          (el) => el.scrollWidth > el.clientWidth + 1
        );
        return {
          buttons: document.querySelectorAll('[data-tone] button').length,
          clipped: clipped.length,
          outside: outside.length,
          sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      expect(measured).toEqual({ buttons: 3, clipped: 0, outside: 0, sideways: 0 });
      await page.context().close();
    }
  );
});
