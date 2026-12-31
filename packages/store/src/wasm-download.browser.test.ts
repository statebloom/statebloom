// @vitest-environment node
//
// A store with a WebAssembly file that the server does not give, or gives slowly, in real browsers. PGlite
// never settles without `pglite.wasm`, nor without `initdb.wasm`, which every new database needs.
import { chromium, firefox, webkit, type Page } from '@playwright/test';
import { afterEach, describe, expect, it } from 'vitest';

import type { Harness, OpenOptions } from './__fixtures__/store/page.js';
import { browserSuite, serveStorePage } from './test/store-browser.js';
import { scaledTimeout as scaled } from './test/timeout-scale.js';
import { WasmDownloadError } from './wasm-blocked.js';

// In the page: the functions given to `evaluate` run there.
declare const harness: Harness;

let files: Record<string, string | Uint8Array> = {};
const served = serveStorePage({ edit: (built) => (files = built) });

/** Boots a store in `page`: `'ready'`, or what `createSyncedStore` rejected with. */
const boot = (page: Page, options: OpenOptions) =>
  page.evaluate(
    (opts) =>
      harness.open(opts).then(
        () => 'ready',
        ({ failure, message, name }: WasmDownloadError) => ({ failure, message, name })
      ),
    options
  );

describe.each([chromium, firefox, webkit])('a store whose WebAssembly file', (type) => {
  const suite = browserSuite(type, served);
  const engine = type.name();
  const failed = (file: string) => {
    const { failure, message, name } = new WasmDownloadError(file);
    return { failure, message, name };
  };
  // `createSyncedStore` rejects with another error once this has passed.
  const bootTimeoutMs = scaled(10_000);

  /** Whether `path` is the file `name` in the build, which adds a hash to the name. */
  const isFile = (path: string, file: string): boolean => {
    const [base = '', type = ''] = file.split('.');
    return path.startsWith(`/assets/${base}-`) && path.endsWith(`.${type}`);
  };
  let restore = (): void => {};
  afterEach(() => restore());
  /** Serves the first `length` bytes of the file `name` until the test ends; a 404 for none. */
  function cut(name: string, length: number): void {
    const [path, file] = Object.entries(files).find(([it]) => isFile(it, name)) ?? [];
    if (path === undefined || typeof file === 'string' || file === undefined) {
      throw new Error(`the build has no ${name}`);
    }
    restore = () => (files[path] = file);
    if (length === 0) delete files[path];
    else files[path] = file.subarray(0, length);
  }

  /** Keeps the file from the workers of `page`'s browser: `asked` resolves once one asks for it. */
  async function hold(page: Page) {
    const asked = Promise.withResolvers<void>();
    const arrives = Promise.withResolvers<void>();
    await page.context().route(
      (url) => isFile(url.pathname, 'pglite.wasm'),
      async (route) => {
        asked.resolve();
        await arrives.promise;
        await route.continue();
      }
    );
    return { asked: asked.promise, release: arrives.resolve };
  }

  it.each(['pglite.wasm', 'initdb.wasm'])(
    `%s is missing rejects and names it, in ${engine}`,
    async (file) => {
      cut(file, 0);
      expect(await boot(await suite.tab(), { bootTimeoutMs })).toEqual(failed(file));
    }
  );

  it.each(['pglite.wasm', 'initdb.wasm'])(`%s is cut short rejects, in ${engine}`, async (file) => {
    cut(file, 100_000);
    const page = await suite.tab();
    expect(await boot(page, { bootTimeoutMs })).toEqual(failed(file));
  });

  it(
    `takes long boots once it is there, in ${engine}`,
    async () => {
      const page = await suite.tab();
      const { asked, release } = await hold(page);
      let answer: unknown;
      const booting = boot(page, { bootTimeoutMs: scaled(60_000) }).then((it) => (answer = it));
      await asked;
      await page.evaluate(() => harness.stored({ withFiles: false })); // the page answers meanwhile
      expect(answer).toBeUndefined();
      release();
      expect(await booting).toBe('ready');
    },
    scaled(90_000)
  );
});
