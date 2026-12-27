// @vitest-environment node
//
// `<sb-switch>` and `progress()` colours in a real engine. jsdom resolves no stylesheet, so only a
// browser shows how the checked-in ui stylesheet paints them: the OFF track against the page in each
// theme (SC 1.4.11, 3:1), and the ON/OFF states and the progress fill under forced colors, where
// author backgrounds are replaced and only system colors the author names survive. The sources are
// bundled by Vite and served with the stylesheet from a loopback origin. Forced colors are emulated
// through Playwright, so the file runs in Chromium only.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const switchPath = resolve(here, 'switch.ts');
const progressPath = resolve(here, 'progress.ts');
// The entry is written outside the package, where a bare `@statebloom/view` does not resolve.
const viewPath = fileURLToPath(import.meta.resolve('@statebloom/view'));
const stylesheet = readFileSync(resolve(here, '../styles.css'), 'utf8');

const entry = `
import { render } from ${JSON.stringify(viewPath)};
import { defineSwitch } from ${JSON.stringify(switchPath)};
import { progress } from ${JSON.stringify(progressPath)};
defineSwitch();
render(progress({ label: 'Upload', value: 40 }), document.getElementById('bar'));
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>switch colours fixture</title>
<link rel="stylesheet" href="/styles.css">
<body style="background:var(--app-bg);color:var(--app-fg)">
<div style="padding:24px">
<sb-switch id="off" label="Off"></sb-switch>
<sb-switch id="on" label="On" checked></sb-switch>
<sb-switch id="own-off"><input type="checkbox" aria-label="Off"></sb-switch>
<sb-switch id="own-on"><input type="checkbox" aria-label="On" checked></sb-switch>
<div id="bar" style="width:200px;margin-top:16px"></div>
</div>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-switch-colours-')), 'entry.ts');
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

let server: Server;
let code: string;
let url: string;

beforeAll(async () => {
  code = await bundle();
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(code);
    } else if (req.url === '/styles.css') {
      res.setHeader('content-type', 'text/css');
      res.end(stylesheet);
    } else {
      res.setHeader('content-type', 'text/html');
      res.end(fixture);
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}, 60_000);

afterAll(() => {
  server?.close();
});

interface Painted {
  readonly barFill: string;
  readonly barOutlineColor: string;
  readonly barOutlineWidth: number;
  readonly barTrack: string;
  readonly offBorder: string;
  readonly offBorderWidth: number;
  readonly offThumb: string;
  readonly offTrack: string;
  readonly onThumb: string;
  readonly onTrack: string;
  /** What each name resolves to as a background colour on this page, in the same notation. */
  readonly probes: Record<string, string>;
}

/** The computed colours of the fixture, plus probes for the named colours. Every colour is read back
 * through a canvas so oklch, system colors and `rgb()` all come out as one `rgb(r, g, b)` string. */
const paint = (
  page: Page,
  probeNames: readonly string[],
  ids: { readonly off: string; readonly on: string } = { off: 'off', on: 'on' }
): Promise<Painted> =>
  page.evaluate(
    ([names, { off, on }]) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      const rgb = (value: string): string => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = '#000';
        context.fillStyle = value;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
        return `rgb(${r}, ${g}, ${b})`;
      };
      const style = (selector: string, pseudo?: string): CSSStyleDeclaration =>
        getComputedStyle(document.querySelector(selector)!, pseudo);
      const probes: Record<string, string> = {};
      for (const name of names) {
        const probe = document.createElement('div');
        probe.style.backgroundColor = name;
        document.body.append(probe);
        probes[name] = rgb(getComputedStyle(probe).backgroundColor);
        probe.remove();
      }
      const track = (id: string): CSSStyleDeclaration => style(`#${id} [role=switch]`);
      // The thumb of an authored checkbox is its `::before`.
      const thumb = (id: string): CSSStyleDeclaration =>
        document.querySelector(`#${id} input`) === null
          ? style(`#${id} [role=switch] > span`)
          : style(`#${id} input`, '::before');
      const bar = style('[role=progressbar]');
      return {
        barFill: rgb(style('[role=progressbar] > div').backgroundColor),
        barOutlineColor: rgb(bar.outlineColor),
        barOutlineWidth: bar.outlineStyle === 'none' ? 0 : Number.parseFloat(bar.outlineWidth),
        barTrack: rgb(bar.backgroundColor),
        offBorder: rgb(track(off).borderTopColor),
        offBorderWidth: Number.parseFloat(track(off).borderTopWidth),
        offThumb: rgb(thumb(off).backgroundColor),
        offTrack: rgb(track(off).backgroundColor),
        onThumb: rgb(thumb(on).backgroundColor),
        onTrack: rgb(track(on).backgroundColor),
        probes,
      };
    },
    [probeNames, ids] as const
  );

const luminance = (colour: string): number => {
  const [r = 0, g = 0, b = 0] = (colour.match(/\d+/g) ?? []).map(Number);
  const channel = (value: number): number => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

const contrast = (a: string, b: string): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};

/** The colour transitions have ended: of a theme change, and of the look an authored checkbox gets. */
const settled = (page: Page): Promise<unknown> =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => 'transitionProperty' in animation)
        .map((animation) => animation.finished)
    )
  );

async function open(
  browser: Browser,
  options: Parameters<Browser['newContext']>[0]
): Promise<{
  context: BrowserContext;
  page: Page;
}> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  await page.waitForSelector('#on [role=switch]');
  return { context, page };
}

/** The rendered switch and the authored checkbox. */
const IDS = [
  { off: 'off', on: 'on' },
  { off: 'own-off', on: 'own-on' },
] as const;

describe('switch and progress colours in chromium', () => {
  let browser: Browser | undefined;

  beforeAll(async () => {
    browser = await chromium.launch();
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  it.each(
    ['light', 'dark', 'high-contrast', 'dark-high-contrast'].flatMap((theme) =>
      IDS.map(({ off, on }) => [theme, off, on] as const)
    )
  )(
    'the OFF track and its border reach 3:1 against the page in the %s theme (#%s)',
    async (theme, off, on) => {
      const { context, page } = await open(browser!, { viewport: { width: 600, height: 400 } });
      try {
        await page.evaluate((name) => {
          document.documentElement.dataset.theme = name;
        }, theme);
        await settled(page);
        const painted = await paint(page, ['var(--app-bg)', 'var(--surface)'], { off, on });
        const appBg = painted.probes['var(--app-bg)']!;
        const surface = painted.probes['var(--surface)']!;
        expect(painted.offBorderWidth).toBeGreaterThan(0);
        for (const background of [appBg, surface]) {
          expect(contrast(painted.offTrack, background)).toBeGreaterThanOrEqual(3);
          expect(contrast(painted.offBorder, background)).toBeGreaterThanOrEqual(3);
        }
        // The thumb stays distinguishable from the OFF track it sits on.
        expect(contrast(painted.offThumb, painted.offTrack)).toBeGreaterThanOrEqual(3);
      } finally {
        await context.close();
      }
    },
    scaled(30_000)
  );

  it.each(IDS)(
    'shows the switch state (#$off, #$on) and the progress fill in system colours under forced colors',
    async (ids) => {
      const { context, page } = await open(browser!, {
        forcedColors: 'active',
        viewport: { width: 600, height: 400 },
      });
      try {
        expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
        await settled(page);
        const painted = await paint(
          page,
          ['Canvas', 'CanvasText', 'Highlight', 'HighlightText'],
          ids
        );
        const { Canvas, CanvasText, Highlight, HighlightText } = painted.probes;

        expect(painted.onTrack).toBe(Highlight);
        expect(painted.onThumb).toBe(HighlightText);
        expect(painted.offTrack).toBe(Canvas);
        expect(painted.offBorder).toBe(CanvasText);
        expect(painted.offBorderWidth).toBeGreaterThan(0);
        expect(painted.offThumb).toBe(CanvasText);
        // The two states must not collapse into one colour.
        expect(painted.onTrack).not.toBe(painted.offTrack);

        expect(painted.barFill).toBe(Highlight);
        expect(painted.barTrack).toBe(Canvas);
        expect(painted.barOutlineColor).toBe(CanvasText);
        expect(painted.barOutlineWidth).toBeGreaterThan(0);
        expect(painted.barFill).not.toBe(painted.barTrack);
      } finally {
        await context.close();
      }
    },
    scaled(30_000)
  );
});
