// Serves the store page and worker of `__fixtures__/data-dir` to real browsers, for the
// `*.browser.test.ts` files.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { Browser, BrowserContext, BrowserType, Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.js';

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../__fixtures__/data-dir/${name}`, import.meta.url));

const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html',
  js: 'text/javascript',
  wasm: 'application/wasm',
};

interface BuiltFile {
  code?: string;
  fileName: string;
  source?: string | Uint8Array;
}

export interface ServeOptions {
  /** Changes the served files, by path, once they are built. */
  edit?: (files: Map<string, string | Uint8Array>) => void;
  /** The `Content-Security-Policy` of the response for `path`; none when absent. */
  policy?: (path: string) => string | undefined;
}

/** Builds and serves the fixture for the calling file; the result gives its origin in a test. */
export function serveStorePage(options: ServeOptions = {}): () => string {
  let server: Server | undefined;
  let origin = '';

  beforeAll(async () => {
    const result = await build({
      configFile: false,
      envFile: false,
      logLevel: 'silent',
      root: fixture('.'),
      build: {
        write: false,
        target: 'esnext',
        minify: false,
        rollupOptions: {
          input: { page: fixture('page.ts'), worker: fixture('store.worker.ts') },
          output: { entryFileNames: '[name].js' },
        },
      },
    });
    const files = new Map<string, string | Uint8Array>([
      ['/', '<!doctype html><title>store</title><script type="module" src="/page.js"></script>'],
    ]);
    for (const { output } of [result].flat() as { output: BuiltFile[] }[]) {
      for (const file of output) files.set(`/${file.fileName}`, file.code ?? file.source ?? '');
    }
    options.edit?.(files);
    server = createServer((req, res) => {
      const { pathname: path, searchParams } = new URL(req.url ?? '/', 'http://localhost');
      if (path === '/block') {
        setTimeout(() => res.end(), Number(searchParams.get('ms')));
        return;
      }
      const body = files.get(path);
      const extension = path === '/' ? 'html' : (path.split('.').at(-1) ?? '');
      const policy = options.policy?.(path);
      res.statusCode = body === undefined ? 404 : 200;
      res.setHeader('content-type', CONTENT_TYPES[extension] ?? 'application/octet-stream');
      if (policy !== undefined) res.setHeader('content-security-policy', policy);
      res.end(body);
    });
    const { promise, resolve } = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', resolve);
    await promise;
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, scaled(60_000));

  afterAll(() => {
    server?.close();
  });

  return () => origin;
}

/** Launches `type` for the suite, and gives each test a context, so storage, of its own. */
export function browserSuite(type: BrowserType, origin: () => string) {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  beforeAll(async () => {
    browser = await type.launch({ timeout: scaled(30_000) });
  }, scaled(60_000));
  beforeEach(async () => {
    context = await browser?.newContext();
  });
  afterEach(async () => {
    await context?.close().catch(() => undefined);
    context = undefined;
  }, scaled(30_000));
  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));
  return {
    async tab(): Promise<Page> {
      if (context === undefined) throw new Error(`${type.name()} did not launch`);
      const page = await context.newPage();
      await page.goto(origin(), { timeout: scaled(30_000) });
      await page.waitForFunction(() => 'harness' in globalThis);
      return page;
    },
  };
}
