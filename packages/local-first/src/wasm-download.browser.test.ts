// @vitest-environment node
//
// A store whose `pglite.wasm` the server does not give, or gives slowly, in real browsers. PGlite never
// settles without it.
import { chromium, firefox, webkit, type Page } from '@playwright/test';
import { afterEach, describe, expect, it } from 'vitest';

import type { Harness, OpenOptions } from './__fixtures__/data-dir/page.js';
import { browserSuite, serveStorePage } from './test/store-browser.js';
import { scaledTimeout as scaled } from './test/timeout-scale.js';
import { WasmDownloadError } from './wasm-blocked.js';

// In the page: the functions given to `evaluate` run there.
declare const harness: Harness;

let files: Record<string, string | Uint8Array> = {};
const served = serveStorePage({ edit: (built) => (files = built) });

/** Boots a store in `page`: `'ready'`, or what `createStore` rejected with. */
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
  const { failure, message, name } = new WasmDownloadError();
  const FAILED = { failure, message, name };
  // `createStore` rejects with another error once this has passed.
  const bootTimeoutMs = scaled(10_000);

  const isWasm = (path: string): boolean => /\/pglite\b[^/]*\.wasm$/.test(path);
  let restore = (): void => {};
  afterEach(() => restore());
  /** Serves the first `length` bytes of `pglite.wasm` until the test ends; a 404 for none. */
  function cut(length: number): void {
    const [path, file] = Object.entries(files).find(([it]) => isWasm(it)) ?? [];
    if (path === undefined || typeof file === 'string' || file === undefined) {
      throw new Error('the build has no pglite.wasm');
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
      (url) => isWasm(url.pathname),
      async (route) => {
        asked.resolve();
        await arrives.promise;
        await route.continue();
      }
    );
    return { asked: asked.promise, release: arrives.resolve };
  }

  it(`is missing rejects in the leader tab and in a waiting follower, in ${engine}`, async () => {
    cut(0);
    const leader = await suite.tab();
    const follower = await suite.tab();
    const { asked, release } = await hold(leader);
    const options: OpenOptions = { bootTimeoutMs, dataDir: 'idb://notes' };
    const leading = boot(leader, options);
    await asked;
    const waiting = boot(follower, options);
    // Its worker waits behind the leader's for the lock of the store.
    await follower.waitForFunction(
      async () => (await navigator.locks.query()).pending?.length !== 0
    );
    release();
    expect(await leading).toEqual(FAILED);
    expect(await waiting).toEqual(FAILED);
  });

  it(`is missing rejects when the worker drives the core itself, in ${engine}`, async () => {
    cut(0);
    const page = await suite.tab();
    expect(await boot(page, { bootTimeoutMs, dataDir: 'memory://', single: true })).toEqual(FAILED);
  });

  it(`is cut short rejects, in ${engine}`, async () => {
    cut(100_000);
    const page = await suite.tab();
    expect(await boot(page, { bootTimeoutMs, dataDir: 'memory://' })).toEqual(FAILED);
  });

  it(
    `takes long boots once it is there, in ${engine}`,
    async () => {
      const page = await suite.tab();
      const { asked, release } = await hold(page);
      let answer: unknown;
      const booting = boot(page, { bootTimeoutMs: scaled(60_000), dataDir: 'idb://notes' }).then(
        (it) => (answer = it)
      );
      await asked;
      await page.evaluate(() => harness.registryEntries()); // the page and its storage answer meanwhile
      expect(answer).toBeUndefined();
      release();
      expect(await booting).toBe('ready');
    },
    scaled(90_000)
  );
});
