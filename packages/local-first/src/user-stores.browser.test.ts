// @vitest-environment node
//
// `wipeUser` in real browsers: afterwards a scan of IndexedDB and of the origin private file system finds
// nothing of the user, in names or contents, and everything of another one. The scan reads all that is
// stored and does not know PGlite's names.
import { chromium, firefox, webkit } from '@playwright/test';
import { describe, it } from 'vitest';

import type { Harness } from './__fixtures__/data-dir/page.js';
import { browserSuite, serveStorePage } from './test/store-browser.js';
import { scaledTimeout as scaled } from './test/timeout-scale.js';

declare const harness: Harness; // in the page: the functions given to `evaluate` run there

const origin = serveStorePage();
const BOOT_LIMIT = scaled(60_000);
// Both are in the files of a store, which names its owner.
const USER = 'jane.doe-4711';
const OTHER = 'sam.roe-0815';
const WS_2 = '00000000-0000-4000-8000-000000000002';

// Playwright's WebKit has no origin private file system in a context without a profile on disk.
const CASES = [
  { type: chromium, own: ['opfs-ahp://pool', 'memfs2opfs://files'] },
  { type: firefox, own: ['opfs-ahp://pool', 'memfs2opfs://files'] },
  { type: webkit, own: ['idb://own'] },
];

describe.concurrent.each(CASES)('wipeUser', ({ type, own }) => {
  const suite = browserSuite(type, origin);

  it(
    `leaves nothing of the user and everything of another, in ${type.name()}`,
    async ({ expect }) => {
      const boot = { bootTimeoutMs: BOOT_LIMIT, userId: USER };
      const leader = await suite.tab();
      await leader.evaluate(async (options) => {
        await harness.open(options);
        await harness.write();
      }, boot);
      const follower = await suite.tab();
      await follower.evaluate((options) => harness.open(options), boot);
      const other = await suite.tab();
      await other.evaluate(
        async (options) => {
          await harness.open(options);
          await harness.write();
        },
        { ...boot, userId: OTHER }
      );
      // Closed stores: another workspace, and the directories the application named.
      const page = await suite.tab();
      const closed = [{ workspaceId: WS_2 }, ...own.map((dataDir) => ({ dataDir }))];
      for (const more of closed) {
        await page.evaluate(
          async (options) => {
            await harness.open(options);
            await harness.write();
            await harness.destroy();
          },
          { ...boot, ...more }
        );
      }
      expect(await page.evaluate((text) => harness.holds(text), USER)).toBe(true);
      const listed = await page.evaluate(() => harness.listStores());
      expect(listed).toHaveLength(closed.length + 2);
      expect(listed.every((it) => it.hasOwner && it.state === 'open')).toBe(true);
      expect(JSON.stringify(listed)).not.toContain(USER);

      await page.evaluate((user) => harness.wipeUser(user), USER);

      expect(await page.evaluate((text) => harness.holds(text), USER)).toBe(false);
      for (const tab of [leader, follower]) {
        await expect.poll(() => tab.evaluate(() => harness.failures())).toEqual(['store-wiped']);
      }
      expect(await other.evaluate(() => harness.failures())).toEqual([]);
      await other.evaluate(() => harness.watch());
      await expect
        .poll(() => other.evaluate(() => harness.titles()), { timeout: scaled(15_000) })
        .toHaveLength(1);
      await other.evaluate(() => harness.destroy());
      expect(await page.evaluate((text) => harness.holds(text), OTHER)).toBe(true);
      expect(await page.evaluate(() => harness.stored())).toMatchObject({ hasMarker: true });
      expect(await page.evaluate(() => harness.listStores())).toHaveLength(1);

      // The user signs in again at once, and the store is a new one.
      await page.evaluate(async (options) => {
        await harness.open(options);
        await harness.destroy();
      }, boot);
      expect(await page.evaluate(() => harness.listStores())).toHaveLength(2);
      for (const user of [USER, OTHER]) await page.evaluate((id) => harness.wipeUser(id), user);
      expect(await page.evaluate(() => harness.stored())).toEqual({
        databases: [],
        directories: [],
        hasMarker: false,
        registered: [],
      });
    },
    7 * BOOT_LIMIT + scaled(60_000)
  );
});

describe.concurrent.each(CASES)('wipeUser and a store that cannot be opened', ({ type }) => {
  const suite = browserSuite(type, origin);

  it(
    `removes one that another Postgres wrote, with the tab that failed to boot it open, in ${type.name()}`,
    async ({ expect }) => {
      const page = await suite.tab();
      const boot = { bootTimeoutMs: BOOT_LIMIT, userId: USER };
      await page.evaluate(async (options) => {
        await harness.open(options);
        await harness.write();
        await harness.destroy();
      }, boot);
      const [listed] = await page.evaluate(() => harness.listStores());
      const database = `/pglite/${listed?.dataDir.replace('idb://', '')}`;
      await page.evaluate((name) => harness.age(name), database);
      const reboot = () =>
        page.evaluate(
          (options) =>
            harness.open(options).then(
              () => 'opened',
              () => 'rejected'
            ),
          boot
        );
      expect(await reboot()).toBe('rejected');
      expect(await page.evaluate((text) => harness.holds(text), USER)).toBe(true);

      await page.evaluate((user) => harness.wipeUser(user), USER);
      expect(await page.evaluate((text) => harness.holds(text), USER)).toBe(false);
      expect(await page.evaluate(() => harness.listStores())).toEqual([]);
      expect(await reboot()).toBe('opened');
    },
    3 * BOOT_LIMIT + scaled(60_000)
  );
});
