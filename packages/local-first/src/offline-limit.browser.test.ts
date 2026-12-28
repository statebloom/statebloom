// @vitest-environment node
//
// The page's side of the offline limit in real browsers: a page that wakes past it is empty before the
// browser can paint it, although its worker does not answer. `offline-limit.test.ts` has the rest.
import { chromium, firefox, webkit, type Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

import type { Harness } from './__fixtures__/data-dir/page.js';
import { browserSuite, serveStorePage } from './test/store-browser.js';
import { scaledTimeout as scaled } from './test/timeout-scale.js';

// In the page: the functions given to `evaluate` run there.
declare const harness: Harness;

const served = serveStorePage();

/** The page shows its one note. */
const shows = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => harness.titles().length), { timeout: scaled(20_000) })
    .toBe(1);

describe.each([chromium, firefox, webkit])('a page past the offline limit', (type) => {
  const suite = browserSuite(type, served);

  it.each(['leader', 'follower'])(
    `is empty in the task in which it wakes, as the %s tab, in ${type.name()}`,
    async (role) => {
      const leader = await suite.tab();
      await leader.evaluate(async () => {
        await harness.open({ dataDir: 'idb://notes', limited: true });
        await harness.write();
        harness.watch();
      });
      await shows(leader);
      const page = role === 'leader' ? leader : await suite.tab();
      if (page !== leader) {
        await page.evaluate(async () => {
          await harness.open({ dataDir: 'idb://notes', limited: true });
          harness.watch();
        });
        await shows(page);
      }

      const woken = await page.evaluate(() => {
        harness.block(1000);
        const { now } = Date;
        Date.now = () => now() + 3_600_001; // of the page alone
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); // as a browser does
        Date.now = now;
        return harness.titles();
      });
      expect(woken).toEqual([]);

      await page.evaluate(() => harness.confirmAccess());
      await shows(page);
    },
    scaled(90_000)
  );
});
