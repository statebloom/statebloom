// @vitest-environment node
//
// A real Back navigation to a page with an `<sb-checkbox-group>`: the browser loads the page again and
// restores the form, box by box. What the group shows, submits and reports has to agree afterwards.
// The element source is bundled by Vite and served from a loopback origin.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type BrowserType } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

const entry = `
import { defineCheckboxGroup } from ${JSON.stringify(resolve(here, 'checkbox-group.ts'))};
defineCheckboxGroup();
const group = document.querySelector('sb-checkbox-group');
let reported = null;
const configure = () => {
  group.configuration = {
    items: [
      { checked: false, label: 'A', value: 'a' },
      { checked: false, label: 'B', value: 'b' },
      { checked: true, label: 'C', value: 'c' },
      { checked: true, disabled: true, label: 'Locked', value: 'locked' },
      { checked: false, label: 'D', value: 'd' },
    ],
    label: 'Group',
    name: 'g',
    onChange: (items) => { reported = items.filter((i) => i.checked).map((i) => i.value); },
  };
};
// A page kept alive in the back/forward cache has nothing to restore; this keeps it out.
addEventListener('unload', () => {});
window.read = () => ({
  entries: new FormData(document.querySelector('form')).getAll('g'),
  reported,
  states: [...group.querySelectorAll('[role=checkbox]')].map((b) => b.getAttribute('aria-checked')),
});
if (location.search === '?late') addEventListener('load', () => setTimeout(configure));
else configure();
`;

const page = '<!doctype html><title>g</title><form><sb-checkbox-group></sb-checkbox-group></form>';

interface Reading {
  readonly entries: string[];
  readonly reported: string[] | null;
  readonly states: string[];
}

let server: Server;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-checkbox-group-restore-'));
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
  server = createServer((req, res) => {
    const script = req.url === '/bundle.js';
    res.setHeader('content-type', script ? 'text/javascript' : 'text/html');
    if (script) res.end(code);
    else if (req.url === '/away') res.end('<!doctype html><title>away</title>');
    else res.end(`${page}<script type="module" src="/bundle.js"></script>`);
  });
  const { promise, resolve: listening } = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', listening);
  await promise;
}, scaled(60_000));

afterAll(() => {
  server?.close();
});

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

describe.each(engines)('Back to a page with an sb-checkbox-group in %s', (name, type) => {
  let browser: Browser | undefined;
  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  it.each(['', '?late'])(
    'agrees with the restored boxes when configured at "%s"',
    async (when) => {
      const context = await browser!.newContext();
      try {
        const tab = await context.newPage();
        const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const box = (index: number) => tab.locator('[role=checkbox]').nth(index);
        const read = async (): Promise<Reading> => (await tab.evaluate('window.read()')) as Reading;

        await tab.goto(`${origin}/${when}`);
        await box(1).click(); // A on
        await box(3).click(); // C off
        expect(await read()).toEqual({
          entries: ['a'],
          reported: ['a', 'locked'],
          states: ['mixed', 'true', 'false', 'false', 'true', 'false'],
        });
        await tab.goto(`${origin}/away`);
        await tab.goBack();
        await box(5).waitFor();
        const back = await read();
        // Chromium restores boxes a script made while the page was still loading. Firefox and WebKit
        // do not, and nor does Chromium after `load`; the group then has its configured choices.
        const restored = name === 'chromium' && when === '';
        expect(back.states).toEqual(
          restored
            ? ['mixed', 'true', 'false', 'false', 'true', 'false']
            : ['mixed', 'false', 'false', 'true', 'true', 'false']
        );
        expect(back.reported).toBeNull(); // a new document, and a restore is no change

        await box(2).click(); // B on
        const next = await read();
        const values = ['a', 'b', 'c', 'locked', 'd'];
        const shown = values.filter((_, index) => next.states[index + 1] === 'true');
        expect(next.reported).toEqual(shown);
        expect(next.entries).toEqual(shown.filter((value) => value !== 'locked'));
      } finally {
        await context.close();
      }
    },
    scaled(30_000)
  );
});
