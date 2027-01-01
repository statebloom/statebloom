// @vitest-environment node
//
// Runs script payloads through every binding `render()` refuses, in production and development bundles
// and in the three engines, with lit-html's own renderer as the control. The browser project cannot do
// this: Vite fixes `NODE_ENV` in the modules it serves there.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAGE_POLICY, policyHeader } from './content-security-policy.js';
import type { Outcome, page as pageSide } from './script-sinks.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const MODES = ['production', 'development'] as const;
type Mode = (typeof MODES)[number];
/** A run waits after each click, for about 3 s in all. */
const RUN_TIMEOUT = scaled(20_000);

// This page is not served under the whole policy, which would block the payloads itself and hide what
// `render()` lets through. The Trusted Types test takes those directives alone, with a policy of the
// page's own, and writes the strings the browser has to refuse.
const TRUSTED_TYPES = policyHeader({
  'require-trusted-types-for': PAGE_POLICY['require-trusted-types-for'],
  'trusted-types': [...PAGE_POLICY['trusted-types'], 'app'],
});

async function bundle(mode: Mode): Promise<string> {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = mode;
  try {
    const result = await build({
      configFile: false,
      envFile: false,
      logLevel: 'silent',
      mode,
      root: here,
      build: {
        write: false,
        target: 'esnext',
        minify: mode === 'production',
        rollupOptions: { input: resolve(here, 'script-sinks.test.support.ts') },
      },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
      'output' in r ? r.output : []
    );
    const chunk = outputs.find((o) => o.type === 'chunk' && o.isEntry);
    if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
    return chunk.code;
  } finally {
    process.env.NODE_ENV = previous;
  }
}

const code = new Map<string, string>();
let server: Server;
let origin: string;

beforeAll(async () => {
  for (const mode of MODES) code.set(`/${mode}.js`, await bundle(mode));
  server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    const script = code.get(url.pathname);
    const mode = MODES.find((known) => known === url.searchParams.get('mode'));
    if (script !== undefined) {
      res.setHeader('content-type', 'text/javascript');
      res.end(script);
    } else if (url.pathname === '/hit.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(`parent.hit(${JSON.stringify(url.searchParams.get('name'))})`);
    } else if (url.pathname === '/' && mode !== undefined) {
      if (url.searchParams.has('trusted-types')) {
        res.setHeader('content-security-policy', TRUSTED_TYPES);
      }
      res.setHeader('content-type', 'text/html');
      res.end(
        `<!doctype html><title>x</title><base href="/base"><script type="module" src="/${mode}.js"></script><body>`
      );
    } else {
      // The page stays where it is when a link leads here.
      res.statusCode = 204;
      res.end();
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);

afterAll(() => {
  server?.close();
});

type PageGlobal = { page: typeof pageSide };

it('a production bundle has no message', () => {
  const message = 'refused the value of';
  expect(code.get('/production.js')!.includes(message)).toBe(false);
  expect(code.get('/development.js')!.includes(message)).toBe(true);
});

describe.each([
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
] as const)('script payloads in %s', (name, type) => {
  let browser: Browser | undefined;
  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  async function open(mode: Mode, query = ''): Promise<{ navigations: string[]; page: Page }> {
    const page = await browser!.newPage();
    await page.goto(`${origin}/?mode=${mode}${query}`);
    await page.waitForFunction(() => 'page' in globalThis);
    const navigations: string[] = [];
    page.on('request', (request) => {
      // A form without an action goes to the page itself. An empty link goes to the base, and WebKit
      // makes an address such as `translate()` of an `animateTransform`.
      const url = new URL(request.url());
      if (request.isNavigationRequest() && url.origin === origin && url.pathname === '/') {
        navigations.push(url.href);
      }
    });
    return { navigations, page };
  }

  it(
    'the control: lit-html alone runs all but the ones this engine ignores',
    async () => {
      const { page } = await open('production');
      const [outcome, expected] = await page.evaluate(async (engine) => {
        const side = (globalThis as unknown as PageGlobal).page;
        return [await side.run('lit-html', false, engine), side.quietIn(engine)] as const;
      }, name);
      await page.close();
      // Exact, so an engine that starts to run one of the others fails here.
      expect(Object.keys(outcome).filter((item) => outcome[item] !== 'ran')).toEqual(expected);
    },
    RUN_TIMEOUT
  );

  it.each([
    ['production', 'the first render', 'statebloom', false],
    ['production', 'an update', 'statebloom', true],
    ['production', 'the first render of watch()', 'watch', false],
    ['production', 'a write of a watched signal', 'watch', true],
    ['development', 'the first render', 'statebloom', false],
    ['development', 'an update', 'statebloom', true],
    ['development', 'the first render of watch()', 'watch', false],
    ['development', 'a write of a watched signal', 'watch', true],
  ] as const)(
    '%s runs none of them on %s',
    async (mode, _when, by, update) => {
      const { navigations, page } = await open(mode);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const outcome: Record<string, Outcome> = await page.evaluate(
        ([how, again]) => (globalThis as unknown as PageGlobal).page.run(how, again),
        [by, update] as const
      );
      await page.close();
      const late = Object.keys(outcome).filter((name) => name.startsWith('late: '));
      expect(late).toHaveLength(3);
      const expected = Object.keys(outcome).map((name): [string, Outcome] => [
        name,
        mode === 'production' || late.includes(name) ? 'quiet' : 'refused',
      ]);
      expect(outcome).toEqual(Object.fromEntries(expected));
      // No form went to the page's own address.
      expect(navigations).toEqual([]);
      // A late value has no caller to throw to: the rejected promise reaches the page.
      // WebKit reports the same message once.
      expect(new Set(errors.filter((message) => message.includes('[SB209]'))).size).toBe(
        mode === 'production' ? 0 : 1
      );
    },
    RUN_TIMEOUT
  );

  it('checks each value where lit-html writes it, whatever the markup', async () => {
    const { page } = await open('production');
    const found = await page.evaluate(() =>
      (globalThis as unknown as PageGlobal).page.generated(573, 4000)
    );
    await page.close();
    expect(found.wrong).toEqual([]);
    // lit-html does move values, also to where one could run.
    expect(found.rendered).toBeGreaterThan(2000);
    expect(found.refused).toBeGreaterThan(50);
  });

  it('production writes something inert in each place', async () => {
    const { page } = await open('production');
    const found = await page.evaluate(() => (globalThis as unknown as PageGlobal).page.written());
    await page.close();
    expect(found.map(([name, written]) => [name, written])).toEqual(
      found.map(([name, , expected]) => [name, expected])
    );
  });

  it('a TrustedHTML passes where the page enforces Trusted Types', async () => {
    const { page } = await open('production', '&trusted-types');
    const found = await page.evaluate(() =>
      (globalThis as unknown as PageGlobal).page.underTrustedTypes()
    );
    await page.close();
    expect(found).toEqual({
      address: '/1.js',
      addressMarked: '/2.js',
      addressMarkedString: 'TypeError',
      marked: '<i>1</i> <i>1</i>',
      // `trustedHtml` is this library's mark, not the browser's.
      markedString: 'TypeError',
      platform: '<i>2</i> <i>2</i>',
    });
  });
});
