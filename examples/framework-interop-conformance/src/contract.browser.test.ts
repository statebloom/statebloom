// The parts of the component contract (ADR-0041) that only a real engine with a real framework
// shows: an author's control under React and Vue, `defaultValue` over renders and a form reset, React
// hydrating both forms in two roots, and the HTML parser delivering a control after its element. The
// page is `contract/page.ts`. `component-spec.ts` runs every published element in all eight hosts.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type Browser,
  type BrowserType,
  chromium,
  firefox,
  type Page,
  webkit,
} from '@playwright/test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Fields, ROOTS } from './contract/app.js';

const here = dirname(fileURLToPath(import.meta.url));
const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

/** One classic script, so that a page can run it before its body is parsed. */
async function bundle(): Promise<string> {
  const result = await build({
    build: {
      minify: false,
      rollupOptions: {
        input: resolve(here, 'contract/page.ts'),
        output: { format: 'iife' },
      },
      target: 'esnext',
      write: false,
    },
    configFile: false,
    // Development builds: they are the ones that report a hydration mismatch.
    define: {
      __VUE_OPTIONS_API__: 'true',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
      'process.env.NODE_ENV': '"development"',
    },
    envFile: false,
    logLevel: 'silent',
    // Lit's own development build logs a banner on every page.
    resolve: { conditions: ['browser', 'module', 'import', 'default'] },
    root: here,
  });
  const chunk = (Array.isArray(result) ? result : [result])
    .flatMap((output) => ('output' in output ? output.output : []))
    .find((output) => output.type === 'chunk' && output.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  return chunk.code;
}

// The page needs no styles. Without the property, SB415 reports the missing stylesheet once a test lasts long enough.
const head =
  '<!doctype html><meta charset="utf-8"><title>contract</title><style>:root { --sb-styles: own }</style>';
const hydrationPage =
  head +
  ROOTS.map(
    (name) => `<div id="${name}">${renderToString(createElement(Fields, { name }))}</div>`
  ).join('') +
  '<script src="/bundle.js"></script>';

let server: Server;
let origin: string;
/** Sends the rest of the `/parsing` page. */
let finishParsing: () => void;

beforeAll(async () => {
  const code = await bundle();
  server = createServer((request, response) => {
    if (request.url === '/bundle.js') {
      response.setHeader('content-type', 'text/javascript');
      response.end(code);
      return;
    }
    response.setHeader('content-type', 'text/html');
    if (request.url === '/hydration') response.end(hydrationPage);
    else if (request.url === '/parsing') {
      response.write(
        `${head}<script src="/bundle.js"></script><body><sb-switch id="s"><label>Alerts `.padEnd(
          2048
        )
      );
      finishParsing = () =>
        response.end(
          '<input type="checkbox" checked></label></sb-switch><sb-button id="b" label="Save"></sb-button>'
        );
    } else response.end(`${head}<body><script src="/bundle.js"></script>`);
  });
  const { promise, resolve: listening } = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', listening);
  await promise;
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);

afterAll(() => {
  server?.close();
});

describe.each(engines)('the component contract in %s', (_name, type) => {
  let browser: Browser | undefined;
  let page: Page;
  let problems: string[];

  beforeAll(async () => {
    browser = await type.launch();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });
  beforeEach(async () => {
    problems = [];
    page = await browser!.newPage();
    page.on('pageerror', (error) => problems.push(String(error)));
    page.on('console', (message) => {
      if (['error', 'warning'].includes(message.type())) problems.push(message.text());
    });
  });
  afterEach(async () => {
    await page.close();
  });

  const view = {
    buttonClass: 'mine',
    icon: false,
    note: false,
    start: 'Oslo',
    text: 'Save',
    tone: 'info',
  };
  const expectNoProblems = async (): Promise<void> => {
    expect(await page.evaluate(() => window.contract.errors)).toEqual([]);
    expect(problems).toEqual([]);
  };

  describe.each(['react', 'vue'] as const)('%s', (host) => {
    const update = (next: Partial<typeof view>): Promise<void> =>
      page.evaluate(([name, state]) => window.contract.update(name, state), [
        host,
        { ...view, ...next },
      ] as const);
    beforeEach(async () => {
      await page.goto(origin);
      await page.evaluate(([name, state]) => window.contract.mount(name, state), [
        host,
        view,
      ] as const);
    });

    it('changes the text, the classes and the siblings of an authored button', async () => {
      const button = page.locator('sb-button > button');
      const node = await button.elementHandle();
      const classes = (): Promise<string[]> => button.evaluate((el) => [...el.classList]);
      const own = (await classes()).filter((name) => name !== 'mine');
      expect(own).toContain('sb:bg-info-strong');

      await update({ text: 'Publish' });
      expect(await page.locator('sb-button').textContent()).toBe('Publish');
      await update({ buttonClass: 'yours wide', text: 'Publish' });
      expect((await classes()).sort()).toEqual([...own, 'wide', 'yours'].sort());
      await update({ icon: true, note: true, tone: 'warning' });
      expect(await page.locator('sb-button').textContent()).toBe('*SaveNew');
      expect(await classes()).toContain('sb:bg-warning-strong');
      expect(await classes()).not.toContain('sb:bg-info-strong');
      await update({ icon: false });
      expect(await page.locator('sb-button').textContent()).toBe('Save');
      expect(await button.evaluate((el, first) => el === first, node)).toBe(true);
      await expectNoProblems();
    });

    it('binds a default that survives a render and that a reset restores', async () => {
      const input = page.locator('x-field input');
      const control = page.locator('sb-switch [role=switch]');
      const shown = async (): Promise<unknown[]> => [
        await input.inputValue(),
        await control.getAttribute('aria-checked'),
      ];
      expect(await shown()).toEqual(['Oslo', 'true']);
      await input.fill('Bergen');
      await control.click();
      await update({ text: 'Publish' });
      expect(await shown()).toEqual(['Bergen', 'false']);
      await page.evaluate(() => document.querySelector('form')!.reset());
      expect(await shown()).toEqual(['Oslo', 'true']);
      await expectNoProblems();
    });
  });

  it('hydrates both forms in two React roots, and keeps text typed before that', async () => {
    await page.goto(`${origin}/hydration`);
    const typed = page.locator('#second-authored input');
    await typed.fill('Bergen');
    const node = await typed.elementHandle();
    const state = (name: string): Promise<unknown[]> =>
      page.evaluate(
        (id) => [
          document.querySelector(`#${id}-authored input`)!.className,
          document.querySelector(`#${id}-authored small`)?.textContent,
          document.querySelector(`#${id}-rendered input`) !== null,
          document.querySelector(`#${id}-button button`)!.classList.contains('sb:bg-info-strong'),
        ],
        name
      );
    const inactive = ['', undefined, false, false];
    const active = ['x-control', 'Help', true, true];
    expect([await state('first'), await state('second')]).toEqual([inactive, inactive]);

    await page.evaluate(() => window.contract.hydrate('first'));
    await expect.poll(() => state('first')).toEqual(active);
    expect(await state('second')).toEqual(inactive);
    expect(await typed.inputValue()).toBe('Bergen');

    await page.evaluate(() => window.contract.hydrate('second'));
    await expect.poll(() => state('second')).toEqual(active);
    expect(await typed.inputValue()).toBe('Bergen');
    expect(await typed.evaluate((el, first) => el === first, node)).toBe(true);
    await expectNoProblems();
  });

  it('waits for the end tag before it decides whether a control was written', async () => {
    const loaded = page.goto(`${origin}/parsing`);
    await expect.poll(() => page.locator('#s label').count()).toBe(1);
    expect(await page.locator('#s').evaluate((el) => el.matches(':defined'))).toBe(true);
    expect(await page.locator('#s [role=switch]').count()).toBe(0);
    finishParsing();
    await loaded;
    expect(await page.locator('#s [role=switch]').evaluate((el) => el.localName)).toBe('input');
    expect(await page.locator('#b button').textContent()).toContain('Save');
    await expectNoProblems();
  });
});
