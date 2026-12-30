// @vitest-environment node
//
// Which colours the overlays paint, with and without the tokens of `@statebloom/ui`. Only a real
// engine substitutes `var()`, so the injected stylesheets are bundled and read in Chromium.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const tokensCss = readFileSync(resolve(here, '../../ui/tokens.css'), 'utf8');

const OVERLAYS = `
<div class="sb-inspector"><button class="sb-inspector__tab" role="tab" aria-selected="true">A</button></div>
<div class="sb-render-hud"></div>
<div class="sb-time-travel-panel">
  <div class="sb-time-travel-panel__slider"><span class="sb-time-travel-panel__thumb"></span></div>
  <p class="sb-time-travel-panel__notice">N</p><span class="sb-time-travel-panel__diff">D</span>
</div>
<div class="sb-signal-graph-panel"></div>
<i id="surface" style="background: var(--sb-surface); color: var(--sb-app-fg)"></i>
<i id="muted" style="background: var(--sb-surface-muted)"></i>
<i id="warning" style="background: var(--sb-warning-soft); color: var(--sb-warning-soft-text)"></i>`;

let browser: Browser | undefined;
let page: Page;
let script: string;

beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: {
      contents: `import * as styles from './styles.ts'; for (const inject of Object.values(styles)) inject();`,
      resolveDir: here,
    },
    bundle: true,
    write: false,
    logLevel: 'silent',
  });
  script = outputFiles[0]!.text;
  browser = await chromium.launch();
  page = await browser.newPage();
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 30_000);

/** The page's own CSS, then the overlays: `[background, color]` of each part. */
async function paint(css: string): Promise<Record<string, [string, string]>> {
  await page.setContent(`<!doctype html><title>x</title><style>${css}</style>${OVERLAYS}`);
  await page.evaluate(script);
  return page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('body [class], body [id]')].map((part) => {
        const { backgroundColor, color } = getComputedStyle(part);
        return [part.id || part.className, [backgroundColor, color]];
      })
    )
  );
}

const PANELS = ['sb-inspector', 'sb-render-hud', 'sb-time-travel-panel', 'sb-signal-graph-panel'];

describe('overlay colours', () => {
  it('are the literal ones without tokens.css, whatever the page calls its own properties', async () => {
    const own = ['surface-elevated', 'surface-sunken', 'surface-warning', 'text-primary']
      .concat('text-warning')
      .map((name) => `--${name}: red;`);
    const parts = await paint(`:root { ${own.join(' ')} }`);
    for (const panel of PANELS) {
      expect(parts[panel]).toEqual(['rgb(27, 27, 31)', 'rgb(238, 238, 238)']);
    }
    expect(parts['sb-inspector__tab']![0]).toBe('rgb(42, 42, 48)');
    expect(parts['sb-time-travel-panel__slider']![0]).toBe('rgb(42, 42, 48)');
    expect(parts['sb-time-travel-panel__thumb']![0]).toBe('rgb(238, 238, 238)');
    expect(parts['sb-time-travel-panel__notice']![0]).toBe('rgb(58, 42, 0)');
    expect(parts['sb-time-travel-panel__diff']![1]).toBe('rgb(255, 153, 0)');
  });

  it("are the theme's with tokens.css", async () => {
    const parts = await paint(tokensCss);
    const [surface, text] = parts['surface']!;
    for (const panel of PANELS) expect(parts[panel]).toEqual([surface, text]);
    expect(parts['sb-inspector__tab']![0]).toBe(parts['muted']![0]);
    expect(parts['sb-time-travel-panel__notice']![0]).toBe(parts['warning']![0]);
    expect(parts['sb-time-travel-panel__diff']![1]).toBe(parts['warning']![1]);
  });
});
