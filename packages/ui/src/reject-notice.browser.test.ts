// @vitest-environment node
//
// rejectNotice focus in a real engine: a keyboard user presses Enter on Retry or Discard, the notice
// leaves the list, and focus must land on the next notice, then on the control the change came
// from, instead of falling to <body>. The Enter key, the removal of the focused button and the
// re-render on the next frame are the engine's own here, not simulated. The source is bundled by
// Vite and served from a loopback origin with a small fixture page.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
// The entry is written to a temporary directory, where a bare `@statebloom/view` does not resolve.
const viewPath = resolve(here, '../node_modules/@statebloom/view/dist/index.js');

// The application re-renders on the next animation frame, as a signals renderer does, so the
// notice leaves the list after the click handler has returned.
const entry = `
import { render } from ${JSON.stringify(viewPath)};
import { rejectNotice } from ${JSON.stringify(resolve(here, 'reject-notice.ts'))};
let rejects = [
  { intentId: 'a', change: { done: true }, auditLabel: 'todo.done.update' },
  { intentId: 'b', change: { title: 'Ship' }, auditLabel: 'todo.title.update' },
];
window.calls = [];
const host = document.getElementById('host');
const origin = document.getElementById('origin');
const drop = (id) => { rejects = rejects.filter((r) => r.intentId !== id); requestAnimationFrame(paint); };
const store = {
  acknowledgeReject: (id) => { window.calls.push('acknowledge ' + id); drop(id); },
};
function paint() {
  render(rejectNotice({
    rejects,
    store,
    reapply: (r) => { window.calls.push('reapply ' + r.intentId); },
    describe: (r) => r.change.done ? 'Marking the todo done was not saved.' : 'Renaming the todo was not saved.',
    returnFocus: () => origin,
  }), host);
}
paint();
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>reject notice fixture</title>
<button id="origin" type="button">Mark done</button>
<div id="host"></div>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-reject-notice-')), 'entry.ts');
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
let browser: Browser | undefined;
let page: Page;

beforeAll(async () => {
  code = await bundle();
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(code);
    } else {
      res.setHeader('content-type', 'text/html');
      res.end(fixture);
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  browser = await chromium.launch();
}, scaled(60_000));

afterAll(async () => {
  await page?.close().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  server?.close();
}, scaled(30_000));

beforeEach(async () => {
  await page?.close().catch(() => undefined);
  page = await browser!.newPage();
  const { port } = server.address() as AddressInfo;
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
}, scaled(30_000));

/** The focused element, by the id, intent id or text that names it. */
const focused = (): Promise<string> =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (el === null || el === document.body) return 'body';
    return (
      el.id || (el.dataset.rejectId ? `notice ${el.dataset.rejectId}` : el.textContent!.trim())
    );
  });

describe('rejectNotice focus in chromium', () => {
  it('Enter on Retry re-applies, acknowledges, and focus lands on the next notice', async () => {
    await page.keyboard.press('Tab'); // Mark done
    await page.keyboard.press('Tab'); // Retry of notice a
    expect(await focused()).toBe('Retry');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-reject-id="a"]', { state: 'detached' });
    await page.waitForFunction(() => document.activeElement !== document.body);
    expect(await focused()).toBe('notice b');
    expect(await page.evaluate(() => (globalThis as { calls?: string[] }).calls)).toEqual([
      'reapply a',
      'acknowledge a',
    ]);
    // From the focused notice, Tab reaches its own Retry.
    await page.keyboard.press('Tab');
    expect(await focused()).toBe('Retry');
  });

  it('resolving the last notice returns focus to the control the change came from', async () => {
    await page.focus('[data-reject-id="a"] button:nth-of-type(2)');
    await page.keyboard.press('Enter'); // Discard a
    await page.waitForSelector('[data-reject-id="a"]', { state: 'detached' });
    await page.waitForFunction(() => document.activeElement !== document.body);
    expect(await focused()).toBe('notice b');
    await page.keyboard.press('Tab'); // Retry of notice b
    await page.keyboard.press('Tab'); // Discard of notice b
    expect(await focused()).toBe('Discard');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-reject-id="b"]', { state: 'detached' });
    await page.waitForFunction(() => document.activeElement !== document.body);
    expect(await focused()).toBe('origin');
  });
});
