// @vitest-environment node
//
// `startRouter` with a lazy route in Chromium, Firefox and WebKit, over both page navigators: the view
// shows once its module has loaded, Back restores the scroll position after that, and the page is
// announced once. The router source is bundled by Vite and served from a loopback origin.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

const entry = `
import { createHistoryNavigator, createNavigationApiNavigator } from ${JSON.stringify(resolve(here, 'navigator.ts'))};
import { startRouter } from ${JSON.stringify(resolve(here, 'start-router.ts'))};
const view = (heading, height) => (container) => {
  const root = container.appendChild(document.createElement('div'));
  root.innerHTML = '<h1>' + heading + '</h1><div style="height:' + height + 'px"></div>';
  return () => root.remove();
};
const navigator_ = location.search === '?navigation-api'
  ? createNavigationApiNavigator()
  : createHistoryNavigator();
startRouter({
  navigator: navigator_,
  container: document.querySelector('main'),
  routes: [
    { path: '/repro', mount: view('Short', 10) },
    { path: '/tall', lazy: () => new Promise((done) => setTimeout(() => done({ mount: view('Long', 4000) }), 150)) },
  ],
  title: (match) => ({ title: match.pathname, announcement: 'Page ' + match.pathname }),
});
globalThis.go = (to) => navigator_.navigate(to);
globalThis.said = [];
new MutationObserver((records) => {
  for (const { target } of records) {
    const region = (target.nodeType === 1 ? target : target.parentElement)?.closest('[aria-live]');
    const text = region?.textContent.trim();
    if (text && globalThis.said.at(-1) !== text) globalThis.said.push(text);
  }
}).observe(document.documentElement, { characterData: true, childList: true, subtree: true });
`;

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-start-router-'));
  try {
    const entryFile = join(dir, 'entry.js');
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
    const chunk = outputs.find((output) => output.type === 'chunk' && output.isEntry);
    if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
    return chunk.code;
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

let server: Server;
let origin: string;

beforeAll(async () => {
  const code = await bundle();
  server = createServer((request, response) => {
    const isScript = request.url === '/bundle.js';
    response.setHeader('content-type', isScript ? 'text/javascript' : 'text/html');
    response.end(
      isScript
        ? code
        : '<!doctype html><title>start</title><main></main><script type="module" src="/bundle.js"></script>'
    );
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, scaled(60_000));

afterAll(() => {
  server.close();
});

describe.each([
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
])('startRouter in %s', (_name, engine) => {
  it.each(['history', 'navigation-api'])(
    'restores the scroll of a lazy route on Back and announces it once (%s)',
    async (kind) => {
      const browser = await engine.launch({ timeout: scaled(30_000) });
      try {
        const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
        await page.goto(`${origin}/repro?${kind}`);
        await page.waitForFunction(() => 'go' in globalThis);
        const go = (to: string) =>
          page.evaluate((path) => (globalThis as unknown as { go(to: string): void }).go(path), to);
        const long = page.getByRole('heading', { name: 'Long' });

        await go('/tall');
        await long.waitFor();
        await page.evaluate('window.scrollTo(0, 1200)');
        await go('/repro');
        await page.getByRole('heading', { name: 'Short' }).waitFor();
        // Messages that come close together are written as one.
        await page.waitForFunction("globalThis.said.some((text) => text.endsWith('Page /repro'))");
        await page.evaluate('globalThis.said.length = 0');
        await page.evaluate('history.back()');
        await long.waitFor();
        await page.waitForFunction('window.scrollY === 1200', undefined, {
          timeout: scaled(5000),
        });
        // The announcer writes after a short delay; a second message would have arrived by then.
        await page.waitForTimeout(500);
        expect(await page.evaluate('globalThis.said')).toEqual(['Page /tall']);
      } finally {
        await browser.close();
      }
    },
    scaled(60_000)
  );
});
