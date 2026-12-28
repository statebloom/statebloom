// @vitest-environment node
//
// `progress()` under a strict policy, observed in real browser engines. `style-src 'self'` of
// the policy every fixture is served with (`content-security-policy.ts`) blocks every `style` attribute (static or set
// with `setAttribute`) and allows CSSOM writes. jsdom enforces no CSP, so only a real engine shows
// whether the determinate fill keeps its width. The progress source is bundled by Vite and served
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
const progressPath = resolve(here, 'progress.ts');
// The entry is written outside the package, where a bare `@statebloom/view` does not resolve.
const viewPath = fileURLToPath(import.meta.resolve('@statebloom/view'));
const stylesheet = readFileSync(resolve(here, '../styles.css'), 'utf8');

const entry = `
import { render } from ${JSON.stringify(viewPath)};
import { progress } from ${JSON.stringify(progressPath)};
const host = document.getElementById('host');
window.show = (value) => render(progress({ label: 'Upload', value }), host);
window.show(70);
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>progress csp fixture</title>
<link rel="stylesheet" href="/styles.css">
<div id="host"></div>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-progress-csp-')), 'entry.ts');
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

/** The fill's rendered width as a fraction of the track's, read at the next animation frame. */
const fillFraction = (page: Page): Promise<number> =>
  page.evaluate(async () => {
    await new Promise((ok) => requestAnimationFrame(ok));
    const track = document.querySelector('[role="progressbar"]')!;
    const fill = track.firstElementChild!;
    return fill.getBoundingClientRect().width / track.getBoundingClientRect().width;
  });

describe.each(engines)('progress() under the policy in %s', (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    page = await context.newPage();
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  }, scaled(60_000));

  // Close the page, then the context, then the browser, each independent of the others so a
  // browser that failed to launch (or a close that throws) cannot leave the process running.
  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  it('determinate fill has width', async () => {
    const initial = await fillFraction(page);
    expect(initial).toBeCloseTo(0.7, 2);

    // A re-render with a new value resizes the same fill.
    await page.evaluate(() => (globalThis as unknown as { show: (v: number) => void }).show(30));
    expect(await fillFraction(page)).toBeCloseTo(0.3, 2);
  });
});
