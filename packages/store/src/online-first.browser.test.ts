// @vitest-environment node
//
// The synced store in real browsers: it keeps nothing in the browser's storage, and two tabs have a store
// each, which meet at the server.
import { chromium, firefox, webkit } from '@playwright/test';
import { describe, expect, it } from 'vitest';

import type { Harness } from './__fixtures__/store/page.js';
import { browserSuite, serveStorePage } from './test/store-browser.js';
import { scaledTimeout as scaled } from './test/timeout-scale.js';

declare const harness: Harness; // in the page: the functions given to `evaluate` run there

const served = serveStorePage();
const TIMEOUT = scaled(90_000);

describe.each([chromium, firefox, webkit])('a synced store', (type) => {
  const suite = browserSuite(type, served);
  // Playwright's WebKit fails `getDirectory()` in a context without a profile on disk, so there the test
  // cannot look at the private file system, and its name does not say that it did.
  const withFiles = type !== webkit;

  it(
    `writes nothing to ${withFiles ? 'IndexedDB, OPFS' : 'IndexedDB'} or localStorage in ${type.name()}`,
    async () => {
      const page = await suite.tab();
      await page.evaluate(async () => {
        await harness.open({});
        await harness.emit('answered');
        harness.flush();
      });
      await expect.poll(() => page.evaluate(() => harness.pending())).toBe(0);
      await page.evaluate(async () => {
        await harness.pull();
        await harness.emit('unsent');
      });
      await expect.poll(() => page.evaluate(() => harness.titles())).toEqual(['answered']);
      const stored = () => page.evaluate((options) => harness.stored(options), { withFiles });
      expect(await stored()).toEqual([]);

      // The scan does see what a page stores.
      await page.evaluate(
        async (options) => {
          localStorage.setItem('a', '1');
          const { promise, resolve } = Promise.withResolvers<void>();
          indexedDB.open('b').onsuccess = () => resolve();
          await promise;
          if (!options.withFiles) return;
          const root = await navigator.storage.getDirectory();
          await root.getFileHandle('c', { create: true });
        },
        { withFiles }
      );
      expect(await stored()).toEqual(['database b', ...(withFiles ? ['file c'] : []), 'item a']);
    },
    TIMEOUT
  );

  it(
    `is one per tab, and a write in one reaches the other through the server in ${type.name()}`,
    async () => {
      const [first, second] = [await suite.tab(), await suite.tab()];
      for (const page of [first, second]) await page.evaluate(() => harness.open({}));

      await first.evaluate(async () => {
        await harness.emit('from the first tab');
      });
      expect(await first.evaluate(() => harness.pending())).toBe(1);
      // The other tab's store holds nothing of the write, and neither does the server.
      expect(await second.evaluate(() => harness.pending())).toBe(0);
      await second.evaluate(() => harness.pull());
      expect(await second.evaluate(() => harness.titles())).toEqual([]);

      await first.evaluate(() => harness.flush());
      await expect.poll(() => first.evaluate(() => harness.pending())).toBe(0);
      await second.evaluate(() => harness.pull());
      await expect
        .poll(() => second.evaluate(() => harness.titles()))
        .toEqual(['from the first tab']);

      // One tab's store closes without the other's.
      await first.close();
      await second.evaluate(async () => {
        await harness.emit('from the second tab');
      });
      expect(await second.evaluate(() => harness.pending())).toBe(1);
    },
    TIMEOUT
  );
});
