// @vitest-environment node
//
// The browser's own dialog before a page with unsaved writes unloads. Only a real browser shows it, and
// only once the user has interacted with the page.
import { chromium, firefox, webkit, type Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

import type { Harness, OpenOptions } from './__fixtures__/data-dir/page.js';
import { browserSuite, serveStorePage } from './test/store-browser.js';
import { scaledTimeout as scaled } from './test/timeout-scale.js';

// In the page: the functions given to `evaluate` run there.
declare const harness: Harness;

const served = serveStorePage();
const TIMEOUT = scaled(90_000);

describe.each([chromium, firefox, webkit])('leaving a page with unsaved writes', (type) => {
  const suite = browserSuite(type, served);

  async function used(options: OpenOptions): Promise<Page> {
    const page = await suite.tab();
    await page.evaluate((given) => harness.open(given), options);
    await page.mouse.click(10, 10);
    return page;
  }

  const reload = (page: Page) =>
    page.evaluate(() => {
      setTimeout(() => location.reload());
    });

  it(
    `asks before a reload and a close, and staying keeps the write, in ${type.name()}`,
    async () => {
      const page = await used({ dataDir: 'memory://' });
      await page.evaluate(() => harness.emit());
      await expect.poll(() => page.evaluate(() => harness.pending())).toBe(1);

      for (const leave of [reload, (it: Page) => it.close({ runBeforeUnload: true })]) {
        const asked = page.waitForEvent('dialog', { timeout: scaled(10_000) });
        await leave(page);
        const dialog = await asked;
        expect(dialog.type()).toBe('beforeunload');
        await dialog.dismiss();
        expect(await page.evaluate(() => harness.pending())).toBe(1);
      }
    },
    TIMEOUT
  );

  it.each<[string, OpenOptions, number]>([
    ['the server has answered every write', { dataDir: 'memory://', online: true }, 0],
    ['the store keeps its writes', { dataDir: 'idb://notes' }, 1],
  ])(
    `does not ask when %s, in ${type.name()}`,
    async (_, options, pending) => {
      const page = await used(options);
      await page.evaluate(async () => {
        await harness.emit();
        harness.flush();
      });
      await expect.poll(() => page.evaluate(() => harness.pending())).toBe(pending);

      const dialogs: string[] = [];
      page.on('dialog', (dialog) => {
        dialogs.push(dialog.type());
        void dialog.accept();
      });
      const reloaded = page.waitForEvent('load', { timeout: scaled(20_000) });
      await reload(page);
      await reloaded;
      expect(dialogs).toEqual([]);
    },
    TIMEOUT
  );
});
