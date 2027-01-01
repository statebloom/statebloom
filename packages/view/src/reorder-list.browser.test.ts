// @vitest-environment node
// `<sb-reorder-list>` where its script never runs: a page with JavaScript off, and one whose module does not
// load. The author's list is then a plain list, and no button shows that does nothing. Node only: it turns
// scripting off for the page. Two of the cases have no style sheet, so they do not depend on one.
import { chromium, firefox, webkit, type Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { preUpgradeCss } from './pre-upgrade.js';
import { servePolicyPage, type PolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const handle = '<button type="button" data-reorder-list-handle hidden></button>';
const MARKUP = `<!doctype html><html lang="en"><head><title>List</title></head><body>
  <sb-reorder-list><ol aria-label="Steps">
    <li data-reorder-list-item="write">Write</li>
    <li data-reorder-list-item="draw">Draw</li>
  </ol></sb-reorder-list>
  <sb-reorder-list><ul aria-label="Columns">
    <li data-reorder-list-item="name">${handle} Name</li>
    <li data-reorder-list-item="date">${handle} Date</li>
  </ul></sb-reorder-list>
  <script type="module" src="/missing.js"></script>
</body></html>`;

let server: PolicyPage;
let reserving: string;
beforeAll(async () => {
  server = await servePolicyPage({ '/': MARKUP, '/pre-upgrade.css': preUpgradeCss() });
  reserving = server.add(
    MARKUP.replace('</head>', '<link rel="stylesheet" href="/pre-upgrade.css"></head>')
  );
});
afterAll(() => server.close());

describe.each([
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
] as const)('<sb-reorder-list> without its script in %s', (_name, type) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(() => browser?.close());

  it.each([
    ['JavaScript is off', false, () => server.url],
    ['the module does not load', true, () => server.url],
    ['it does not load under pre-upgrade.css', true, () => reserving],
  ] as const)('shows the lists in order and no button when %s', async (_case, scripting, url) => {
    const page = await browser.newPage({ javaScriptEnabled: scripting });
    await page.goto(url());
    const lists = page.getByRole('list');
    const shown = async (index: number): Promise<string[]> =>
      (await lists.nth(index).getByRole('listitem').allInnerTexts()).map((text) => text.trim());
    expect(await shown(0)).toEqual(['Write', 'Draw']);
    expect(await shown(1)).toEqual(['Name', 'Date']);
    expect(await lists.nth(0).getByRole('listitem').first().isVisible()).toBe(true);
    expect(await page.getByRole('button').count()).toBe(0);
    await page.keyboard.press('Tab');
    expect(await page.locator('button:focus').count()).toBe(0);
    await page.close();
  });
});
