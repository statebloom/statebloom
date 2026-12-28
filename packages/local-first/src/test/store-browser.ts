// Serves the store page and worker of `__fixtures__/data-dir` to real browsers, for the
// `*.browser.test.ts` files, under the policies of `@statebloom/view/content-security-policy`.
import { fileURLToPath } from 'node:url';
import type { Browser, BrowserContext, BrowserType, Page } from '@playwright/test';
import {
  PAGE_POLICY,
  STORE_WORKER_POLICY,
  type ContentSecurityPolicy,
} from '@statebloom/view/content-security-policy';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';

import {
  servePolicyPage,
  type PolicyPage,
  type PolicyPageOptions,
} from '../../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.js';

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../__fixtures__/data-dir/${name}`, import.meta.url));

/** The page creates its worker through a Trusted Types policy of its own. */
const STORE_PAGE_POLICY: ContentSecurityPolicy = {
  ...PAGE_POLICY,
  'trusted-types': [...PAGE_POLICY['trusted-types'], 'store-worker'],
};

interface BuiltFile {
  code?: string;
  fileName: string;
  source?: string | Uint8Array;
}

export interface ServeOptions extends Pick<PolicyPageOptions, 'deliberate'> {
  /** Changes the served files, by path, once they are built. */
  edit?: (files: Record<string, string | Uint8Array>) => void;
  /** The policy of the worker's response; `STORE_WORKER_POLICY` when absent. */
  workerPolicy?: () => ContentSecurityPolicy;
}

/** Builds and serves the fixture for the calling file, which fails when a page or a worker breaks
 * its policy. The result gives the served page in a test. */
export function serveStorePage({
  deliberate,
  edit,
  workerPolicy = () => STORE_WORKER_POLICY,
}: ServeOptions = {}): () => PolicyPage {
  let served: PolicyPage | undefined;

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
          input: { page: fixture('page.ts') },
          output: { entryFileNames: '[name].js' },
        },
      },
      worker: { format: 'es', rollupOptions: { output: { entryFileNames: 'worker.js' } } },
    });
    const files: Record<string, string | Uint8Array> = {
      '/': '<!doctype html><title>store</title><script type="module" src="/page.js"></script>',
    };
    for (const { output } of [result].flat() as { output: BuiltFile[] }[]) {
      for (const file of output) files[`/${file.fileName}`] = file.code ?? file.source ?? '';
    }
    edit?.(files);
    served = await servePolicyPage(files, {
      ...(deliberate === undefined ? {} : { deliberate }),
      handle(url, respond) {
        if (url.pathname !== '/block') return false;
        setTimeout(respond, Number(url.searchParams.get('ms')));
        return true;
      },
      policy: (path) => (path === '/worker.js' ? workerPolicy() : STORE_PAGE_POLICY),
    });
  }, scaled(60_000));

  afterAll(() => served?.close());

  return () => {
    if (served === undefined) throw new Error('the store page is not served yet');
    return served;
  };
}

/** Launches `type` for the suite, and gives each test a context, so storage, of its own. */
export function browserSuite(type: BrowserType, served: () => PolicyPage) {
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
      await page.goto(served().url, { timeout: scaled(30_000) });
      await page.waitForFunction(() => 'harness' in globalThis);
      return page;
    },
  };
}
