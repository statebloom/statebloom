// @vitest-environment node
//
// The control of every other `*.browser.test.ts`: a page that breaks the policy fails its file. Each
// engine has to enforce `PAGE_POLICY`, Trusted Types included, and report what it blocked.
import { chromium, firefox, webkit } from '@playwright/test';
import { describe, expect, it } from 'vitest';

import { PAGE_POLICY, policyHeader } from './content-security-policy.js';
import { servePolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const page = `<!doctype html><meta charset="utf-8"><title>violations</title>
<p id="text" style="color: rgb(1, 2, 3)">Text</p>
<script>window.inlineRan = true;</script>
<script src="/violate.js"></script>`;

const script = `
try { document.getElementById('text').innerHTML = '<b>markup</b>'; } catch (error) { window.refused = error.name; }
`;

it('writes one header value', () => {
  expect(
    policyHeader({ ...PAGE_POLICY, 'connect-src': ["'self'", 'https://api.example.com'] })
  ).toBe(
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
      "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; " +
      "require-trusted-types-for 'script'; trusted-types lit-html; " +
      "connect-src 'self' https://api.example.com"
  );
});

describe.each([chromium, firefox, webkit])('PAGE_POLICY', (type) => {
  it(
    `blocks and reports inline style, inline script and markup from a string in ${type.name()}`,
    async () => {
      const served = await servePolicyPage({ '/': page, '/violate.js': script });
      const browser = await type.launch();
      try {
        const tab = await browser.newPage();
        await tab.goto(served.url);
        expect(
          await tab.evaluate(() => ({
            color: getComputedStyle(document.getElementById('text')!).color,
            inlineRan: 'inlineRan' in window,
            refused: Reflect.get(window, 'refused') as unknown,
          }))
        ).toEqual({ color: 'rgb(0, 0, 0)', inlineRan: false, refused: 'TypeError' });
        await expect.poll(() => served.violations().length, { timeout: scaled(5000) }).toBe(3);
      } finally {
        await browser.close();
      }
      const reported = served.violations().join('\n');
      for (const directive of ['style-src', 'script-src', 'require-trusted-types-for']) {
        expect(reported).toContain(directive);
      }
      await expect(served.close()).rejects.toThrow('Content-Security-Policy violations');
    },
    scaled(60_000)
  );
});
