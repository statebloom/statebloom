// The message a new project shows when it cannot start: with JavaScript off, when its module does not
// load, and when the module throws before the app has mounted. The page of the minimal project, with its
// script and stylesheet, is served under its policy; the module is a stand-in, so nothing is built. The
// application has the same script and the same message in its page.
import { readFileSync } from 'node:fs';
import { chromium, firefox, webkit, type Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { servePolicyPage, type PolicyPage } from '../../view/src/policy-page.test.support.ts';

const template = (path: string): string =>
  readFileSync(new URL(`../template/${path}`, import.meta.url), 'utf8');

const files = {
  '/': template('index.html'),
  '/load-failure.js': template('public/load-failure.js'),
  '/src/app.css': template('src/app.css'),
};

let mounts: PolicyPage;
let throws: PolicyPage;

beforeAll(async () => {
  mounts = await servePolicyPage({ ...files, '/src/app.ts': 'window.ran = true;' });
  throws = await servePolicyPage({
    ...files,
    '/src/app.ts': "window.ran = true; throw new Error('not mounted');",
  });
});

afterAll(async () => {
  await mounts?.close();
  await throws?.close();
});

describe.each([chromium, firefox, webkit])('a new project that cannot start', (type) => {
  const engine = type.name();
  let browser: Browser | undefined;

  beforeAll(async () => {
    browser = await type.launch();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
  }, 30_000);

  it(`asks for JavaScript where it is off in ${engine}`, async () => {
    const page = await browser!.newPage({ javaScriptEnabled: false });
    await page.goto(mounts.url);
    expect(await page.locator('noscript p').isVisible()).toBe(true);
    expect(await page.locator('#app-failed').isVisible()).toBe(false);
    await page.close();
  });

  it(`says so when the module is blocked in ${engine}`, async () => {
    const page = await browser!.newPage();
    await page.route('**/src/app.ts', (route) => route.abort());
    await page.goto(mounts.url);
    await page.locator('#app-failed').waitFor({ state: 'visible' });
    await page.close();
  });

  it(`says so when the module throws in ${engine}`, async () => {
    const page = await browser!.newPage();
    await page.goto(throws.url);
    await page.locator('#app-failed').waitFor({ state: 'visible' });
    await page.close();
  });

  it(`says nothing when the module runs in ${engine}`, async () => {
    const page = await browser!.newPage();
    await page.goto(mounts.url);
    await page.waitForFunction(() => 'ran' in window);
    expect(await page.locator('#app-failed').isVisible()).toBe(false);
    expect(await page.locator('noscript p').isVisible()).toBe(false);
    await page.close();
  });
});
