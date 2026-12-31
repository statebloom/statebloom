// @vitest-environment node
//
// The switch thumb and the other fixed-size factory buttons' marks, measured in Chromium against the
// checked-in `styles.css` as a default Vite build emits it, lowered to Vite's default CSS target. The
// stylesheet ships no preflight, so a `<button>` that sets no padding keeps the browser's `1px 6px`,
// which shifts the thumb out of its track and squeezes a sized child.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
// The entry is written outside the package, where a bare `@statebloom/view` does not resolve.
const viewPath = fileURLToPath(import.meta.resolve('@statebloom/view'));

const entry = `
import ${JSON.stringify(resolve(here, '../styles.css'))};
import { registerIcons, svg } from ${JSON.stringify(viewPath)};
import { defineCheckbox } from ${JSON.stringify(resolve(here, 'checkbox.ts'))};
import { defineDatePicker } from ${JSON.stringify(resolve(here, 'date-picker.ts'))};
import { defineSwitch } from ${JSON.stringify(resolve(here, 'switch.ts'))};
const glyph = svg\`<path d="M0 0h24v24H0z" />\`;
registerIcons({ ArrowLeft: glyph, ArrowRight: glyph, Calendar: glyph });
defineCheckbox();
defineDatePicker();
defineSwitch();
Object.assign(document.getElementById('mixed'), { indeterminate: true, label: 'Mixed' });
`;

async function bundle(): Promise<{ code: string; css: string }> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-switch-geometry-')), 'entry.ts');
  writeFileSync(entryFile, entry);
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: here,
    // No `target` or `cssTarget`: the CSS is lowered as a consumer's default build lowers it.
    build: { write: false, rollupOptions: { input: entryFile } },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
    'output' in r ? r.output : []
  );
  const chunk = outputs.find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  const sheet = outputs.find((o) => o.type === 'asset' && o.fileName.endsWith('.css'));
  if (sheet?.type !== 'asset') throw new Error('vite produced no stylesheet');
  return { code: chunk.code, css: String(sheet.source) };
}

let browser: Browser | undefined;
let page: Page;
let css: string;
let server: PolicyPage;

beforeAll(async () => {
  const built = await bundle();
  css = built.css;
  server = await servePolicyPage({ '/bundle.js': built.code });
  browser = await chromium.launch();
  page = await browser.newPage();
}, scaled(60_000));

afterAll(async () => {
  await page?.close().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  await server?.close();
}, scaled(30_000));

type Dir = 'ltr' | 'rtl';

/** The page's `dir`, then the `dir` of each wrapper around the elements, outermost first. */
async function load(dir: Dir, ...wrappers: Dir[]): Promise<void> {
  await page.goto(
    server.add(
      `<!doctype html><html lang="en" dir="${dir}" data-theme="light"><head></head><body>` +
        wrappers.map((wrapper) => `<div dir="${wrapper}">`).join('') +
        '<sb-switch id="off" label="Off"></sb-switch><sb-switch id="on" label="On" checked></sb-switch>' +
        '<sb-checkbox id="mixed"></sb-checkbox><sb-date-picker id="date" label="Date" value="2026-01-15"></sb-date-picker>' +
        '</div>'.repeat(wrappers.length) +
        '<script type="module" src="/bundle.js"></script></body></html>',
      [css]
    )
  );
  await page.locator('#on [role=switch]').waitFor();
}

/** The space between a button's only child and each of the button's edges. */
const insets = (selector: string) =>
  page.$eval(selector, (button) => {
    const child = button.firstElementChild!;
    const outer = button.getBoundingClientRect();
    const inner = child.getBoundingClientRect();
    return {
      top: inner.top - outer.top,
      right: outer.right - inner.right,
      bottom: outer.bottom - inner.bottom,
      left: inner.left - outer.left,
      width: inner.width,
    };
  });

describe('styles.css: fixed-size button children without preflight in Chromium', () => {
  it.each<Dir[]>([['ltr'], ['rtl'], ['rtl', 'ltr'], ['ltr', 'rtl'], ['ltr', 'rtl', 'ltr']])(
    'the switch thumb sits inside its track, mirrored by its nearest dir (%s %s %s)',
    async (...dirs) => {
      await load(...(dirs as [Dir, ...Dir[]]));
      const off = await insets('#off [role=switch]');
      const on = await insets('#on [role=switch]');
      // The end the thumb rests against: left for off in LTR, mirrored by RTL.
      const [offEnd, onEnd] = dirs.at(-1) === 'ltr' ? [off.left, on.right] : [off.right, on.left];
      expect(offEnd).toBeCloseTo(3);
      expect(onEnd).toBeCloseTo(offEnd);
      for (const thumb of [off, on]) {
        expect(Math.min(thumb.left, thumb.right)).toBeCloseTo(offEnd);
        expect(thumb.top).toBeCloseTo(thumb.bottom);
      }
    }
  );

  it('keeps the indeterminate checkbox mark at its own width', async () => {
    await load('ltr');
    expect((await insets('#mixed [role=checkbox]')).width).toBeCloseTo(10);
  });

  it('keeps the date picker month arrows at their icon size and without the browser border', async () => {
    await load('ltr');
    await page.locator('#date [data-date-picker-trigger]').click();
    expect((await insets('[data-date-picker-prev-month]')).width).toBeCloseTo(16);
    expect((await insets('[data-date-picker-next-month]')).width).toBeCloseTo(16);
    for (const selector of ['[data-date-picker-prev-month]', '[data-date-picker-next-month]']) {
      const borders = await page.$eval(selector, (button) => {
        const style = getComputedStyle(button);
        return [
          style.borderTopWidth,
          style.borderRightWidth,
          style.borderBottomWidth,
          style.borderLeftWidth,
        ];
      });
      expect(borders).toEqual(['0px', '0px', '0px', '0px']);
    }
  });
});
