// The message a new project shows when it cannot start: with JavaScript off, when its module does not
// load, and when the module throws before the app has mounted. The page of each project, the default
// application and the `--minimal` one, with its scripts and stylesheet, is served under its policy; the
// module is a stand-in, so nothing is built.
import { readFileSync } from 'node:fs';
import { chromium, firefox, webkit, type Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { servePolicyPage, type PolicyPage } from '../../view/src/policy-page.test.support.ts';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** The files of each project, as the scaffold writes them: `template-app/` over `template/`. */
const PROJECTS = {
  'default application': {
    '/': read('template-app/index.html'),
    '/theme.js': read('template-app/public/theme.js'),
    '/load-failure.js': read('template/public/load-failure.js'),
    '/src/app.css': read('template-app/src/app.css'),
  },
  '--minimal project': {
    '/': read('template/index.html'),
    '/load-failure.js': read('template/public/load-failure.js'),
    '/src/app.css': read('template/src/app.css'),
  },
};

describe.each([chromium, firefox, webkit])('the no-build page in a browser', (type) => {
  it(`asks for JavaScript where it is off in ${type.name()}`, async () => {
    const server = await servePolicyPage({ '/': read('template/no-build.html') });
    const browser = await type.launch();
    try {
      const page = await browser.newPage({ javaScriptEnabled: false });
      await page.goto(server.url);
      expect(await page.locator('noscript p').isVisible()).toBe(true);
    } finally {
      await browser.close();
      await server.close();
    }
  }, 60_000);
});

describe.each(Object.entries(PROJECTS))('the %s that cannot start', (_project, files) => {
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

  describe.each([chromium, firefox, webkit])('in a browser', (type) => {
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
});
