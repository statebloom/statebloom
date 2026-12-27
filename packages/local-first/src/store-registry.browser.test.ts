// @vitest-environment node
//
// The registry of stores in real browsers: the data directory the library names, and a tab whose
// worker sleeps through a wipe. The names a script on the origin can list are read from the browser.
import { chromium, firefox, webkit } from '@playwright/test';
import { describe, it } from 'vitest';

import type { Harness } from './__fixtures__/data-dir/page.js';
import { browserSuite, serveStorePage } from './test/store-browser.js';
import { scaledTimeout as scaled } from './test/timeout-scale.js';

declare const harness: Harness; // in the page: the functions given to `evaluate` run there

const origin = serveStorePage();
const BOOT_LIMIT = scaled(60_000);
const USER = 'jane.doe-4711';

const ENGINES = [{ type: chromium }, { type: firefox }, { type: webkit }];

// One test in each suite: concurrent tests of one suite would share its browser context. Each takes
// `expect` from its own context, since the imported one's `poll` loses its test between two of them.
describe.concurrent.each(ENGINES)(
  'a store whose directory the library names, after a reload',
  ({ type }) => {
    const suite = browserSuite(type, origin);

    it(
      `opens again with its data, apart from another user's, in ${type.name()}`,
      async ({ expect }) => {
        const page = await suite.tab();
        const options = { bootTimeoutMs: BOOT_LIMIT, userId: USER };
        await page.evaluate(async (opts) => {
          await harness.open(opts);
          await harness.write();
        }, options);
        const names = await page.evaluate(() => harness.names());
        const before = await page.evaluate(() => harness.registryEntries());
        expect(before).toHaveLength(1);
        // The scan sees the store and its locks, and no name or entry says whose it is.
        const directory = before[0]?.dataDir.replace('idb://', '') ?? '';
        expect(names).toContain(`/pglite/${directory}`);
        expect(names).toContain(`statebloom:idb://${directory}`);
        expect(JSON.stringify([names, before])).not.toContain(USER);

        await page.reload();
        await page.waitForFunction(() => 'harness' in globalThis);
        // The write made before the reload is in the store, so this boot sends it.
        await page.evaluate((opts) => harness.open({ ...opts, online: true }), options);
        await expect
          .poll(() => page.evaluate(() => harness.sent().length), { timeout: scaled(30_000) })
          .toBe(1);
        expect(await page.evaluate(() => harness.registryEntries())).toEqual(before);

        const other = await suite.tab();
        await other.evaluate((opts) => harness.open({ ...opts, userId: 'user-b' }), options);
        const stored = await other.evaluate(() => harness.registryEntries());
        expect(new Set(stored.map((entry) => entry.dataDir)).size).toBe(2);
        expect(new Set(stored.map((entry) => entry.ownerKey)).size).toBe(2);
      },
      3 * BOOT_LIMIT + scaled(60_000)
    );
  }
);

describe.concurrent.each(ENGINES)(
  'a store wiped while the worker of another tab sleeps',
  ({ type }) => {
    const suite = browserSuite(type, origin);

    it(
      `is not opened again by that tab, in ${type.name()}`,
      async ({ expect }) => {
        const leader = await suite.tab();
        const late = await suite.tab();
        const options = { bootTimeoutMs: BOOT_LIMIT, userId: USER };
        await leader.evaluate(async (opts) => {
          await harness.open(opts);
          await harness.write();
        }, options);
        await late.evaluate((opts) => harness.open(opts), options);
        await late.evaluate(() => {
          harness.block(9000);
          harness.write().catch(() => undefined); // held by the worker, and never sent
        });
        await leader.evaluate(() => harness.wipe());
        // The wipe gave up waiting for the tab, which still sleeps.
        expect(await late.evaluate(() => harness.failures())).toEqual([]);

        await expect
          .poll(() => late.evaluate(() => harness.failures()), { timeout: scaled(30_000) })
          .toEqual(['store-wiped']);
        expect(await leader.evaluate(() => harness.stored())).toEqual({
          databases: [],
          directories: [],
          hasMarker: false,
          registered: [],
        });
      },
      2 * BOOT_LIMIT + scaled(60_000)
    );
  }
);

describe.concurrent.each(ENGINES)('a store whose wipe was cut short', ({ type }) => {
  const suite = browserSuite(type, origin);

  it(
    `is removed before the next boot opens one, in ${type.name()}`,
    async ({ expect }) => {
      const page = await suite.tab();
      const options = { bootTimeoutMs: BOOT_LIMIT, userId: USER };
      await page.evaluate(async (opts) => {
        await harness.open(opts);
        await harness.write();
        await harness.destroy();
        await harness.markWiping();
      }, options);
      const [marked] = await page.evaluate(() => harness.registryEntries());
      await page.evaluate(async (opts) => {
        await harness.open(opts);
        await harness.destroy();
      }, options);

      const stored = await page.evaluate(() => harness.stored());
      expect(stored.hasMarker).toBe(false);
      expect(stored.databases).toHaveLength(1);
      expect(stored.registered).toHaveLength(1);
      expect(stored.registered).not.toContain(marked?.dataDir);
    },
    2 * BOOT_LIMIT + scaled(30_000)
  );
});
