// @vitest-environment node
//
// `<sb-combobox>` under a strict style CSP, observed in real browser engines. The page is served with
// `Content-Security-Policy: style-src 'self'`, which blocks every `style` attribute (static or set
// with `setAttribute`) and allows CSSOM writes. jsdom enforces no CSP, so only a real engine shows
// whether the listbox is still placed under its input. The page loads no stylesheet: `view` on its
// own must position the listbox. The combobox source is bundled by Vite and served from a loopback
// origin.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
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

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const comboboxPath = resolve(here, 'combobox.ts');

const CSP = "style-src 'self'";

const entry = `
import { defineCombobox } from ${JSON.stringify(comboboxPath)};
defineCombobox();
Object.assign(document.getElementById('fruit'), {
  label: 'Fruit',
  options: [
    { value: 'apple', label: 'Apple' },
    { value: 'banana', label: 'Banana' },
    { value: 'cherry', label: 'Cherry' },
  ],
});
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>combobox csp fixture</title>
<p>Lead text so the input does not sit at the viewport origin.</p>
<sb-combobox id="fruit"></sb-combobox>
<script type="module" src="/bundle.js"></script>`;

// Runs before any page script, so it records violations from the first render on.
const recordViolations = (): void => {
  const g = globalThis as unknown as { violations: string[] };
  g.violations = [];
  document.addEventListener('securitypolicyviolation', (event) => {
    g.violations.push(`${event.violatedDirective} ${event.blockedURI}`);
  });
};

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-combobox-csp-')), 'entry.ts');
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

let server: Server;
let code: string;

beforeAll(async () => {
  code = await bundle();
  server = createServer((req, res) => {
    res.setHeader('content-security-policy', CSP);
    if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(code);
    } else {
      res.setHeader('content-type', 'text/html');
      res.end(fixture);
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
}, 60_000);

afterAll(() => {
  server?.close();
});

describe.each(engines)("sb-combobox under style-src 'self' in %s", (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    await context.addInitScript(recordViolations);
    page = await context.newPage();
    const { port } = server.address() as AddressInfo;
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
    await page.waitForSelector('#fruit [data-combobox-input]');
  }, scaled(60_000));

  // Close the page, then the context, then the browser, each independent of the others so a
  // browser that failed to launch (or a close that throws) cannot leave the process running.
  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  it('listbox is positioned under a strict CSP', async () => {
    // Open from inside the page and read at the first animation frame after opening, the frame
    // whose paint is the listbox's first: it must already be anchored there.
    const placed = await page.evaluate(async () => {
      const input = document.querySelector<HTMLInputElement>('#fruit [data-combobox-input]')!;
      input.focus();
      input.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' })
      );
      await new Promise((ok) => requestAnimationFrame(ok));
      const listbox = document.querySelector<HTMLElement>('#fruit [data-combobox-listbox]')!;
      const style = getComputedStyle(listbox);
      const from = input.getBoundingClientRect();
      const to = listbox.getBoundingClientRect();
      return {
        position: style.position,
        marginTop: style.marginTop,
        marginLeft: style.marginLeft,
        gap: to.top - from.bottom,
        leftDelta: to.left - from.left,
      };
    });
    const violations = await page.evaluate(async () => {
      // A violation event is dispatched from a task the engine queues, and a clean run has no event
      // to await, so give any pending one a short real-time window to land before reading.
      await new Promise((ok) => setTimeout(ok, 50));
      return (globalThis as unknown as { violations: string[] }).violations;
    });
    expect(violations).toEqual([]);
    expect(placed.position).toBe('fixed');
    expect(placed.marginTop).toBe('0px');
    expect(placed.marginLeft).toBe('0px');
    // AnchorController's `offset: 4`, `bottom-start`.
    expect(placed.gap).toBeCloseTo(4, 0);
    expect(placed.leftDelta).toBeCloseTo(0, 0);
  });
});
