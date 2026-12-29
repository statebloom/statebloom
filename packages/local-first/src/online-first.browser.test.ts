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

  it(
    `writes nothing to IndexedDB, OPFS or localStorage in ${type.name()}`,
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
      expect(await page.evaluate(() => harness.stored())).toEqual([]);

      // The scan does see what a page stores.
      await page.evaluate(async () => {
        localStorage.setItem('a', '1');
        const { promise, resolve } = Promise.withResolvers<void>();
        indexedDB.open('b').onsuccess = () => resolve();
        await promise;
      });
      expect(await page.evaluate(() => harness.stored())).toEqual(['database b', 'item a']);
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
