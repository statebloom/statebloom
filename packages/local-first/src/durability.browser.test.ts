// @vitest-environment node
//
// What a store says of its data in real browsers: whether the browser may evict it, and whether the
// boot made it. Playwright's Firefox asks the user before it grants persistent storage, so a request
// there has no answer.
import { chromium, firefox, webkit } from '@playwright/test';
import { describe, it } from 'vitest';

import type { Harness } from './__fixtures__/data-dir/page.js';
import { browserSuite, serveStorePage } from './test/store-browser.js';
import { scaledTimeout as scaled } from './test/timeout-scale.js';

declare const harness: Harness; // in the page: the functions given to `evaluate` run there

const served = serveStorePage();
const BOOT_LIMIT = scaled(60_000);

const ENGINES = [{ type: chromium }, { type: firefox }, { type: webkit }];

// One test in each suite: concurrent tests of one suite would share its browser context.
describe.concurrent.each(ENGINES)('the durability of a store', ({ type }) => {
  const suite = browserSuite(type, served);

  it(
    `is what the browser says, and a new or cleared store is told as made, in ${type.name()}`,
    async ({ expect }) => {
      const page = await suite.tab();
      const options = { bootTimeoutMs: BOOT_LIMIT };
      const reopen = async (): Promise<boolean> => {
        await page.reload();
        await page.waitForFunction(() => 'harness' in globalThis);
        await page.evaluate((opts) => harness.open(opts), options);
        return page.evaluate(() => harness.created());
      };

      await page.evaluate((opts) => harness.open(opts), options);
      expect(await page.evaluate(() => harness.created())).toBe(true);
      const asked = await page.evaluate(() => harness.askDurability(3000));
      expect(asked.before).toBe('best-effort');
      expect(asked.after).toBe('best-effort');
      expect(asked.answer ?? 'best-effort').toBe('best-effort');

      await page.evaluate(() => harness.destroy());
      expect(await reopen()).toBe(false);

      await page.evaluate(() => harness.destroy());
      await page.reload();
      await page.waitForFunction(() => 'harness' in globalThis);
      await page.evaluate(() => harness.clearStorage());
      expect(await reopen()).toBe(true);

      await page.evaluate(() => harness.grantPersistence());
      expect(await page.evaluate(() => harness.durability())).toBe('best-effort');
      expect((await page.evaluate(() => harness.askDurability(3000))).answer).toBe('persistent');
      expect(await page.evaluate(() => harness.durability())).toBe('persistent');

      const memory = await suite.tab();
      await memory.evaluate((opts) => harness.open({ ...opts, dataDir: 'memory://' }), options);
      expect(await memory.evaluate(() => harness.created())).toBe(true);
      expect(await memory.evaluate(() => harness.durability())).toBe('memory');
    },
    3 * BOOT_LIMIT + scaled(60_000)
  );
});
