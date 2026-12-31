// @vitest-environment node
//
// The `sb:` variant of variants.css in an application's own Tailwind build, observed in Chromium: a utility
// passed through `class` wins over the component's without `@statebloom/ui/merge`, and the application's
// utility of the same name is a rule of its own (ADR-0046 §7). For the prebuilt sheet see
// src/override-cascade.browser.test.ts.
import { readFileSync } from 'node:fs';
import { chromium, type Browser } from '@playwright/test';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { compileTailwind } from '../../scripts/statebloom-guards/design-tokens.mjs';
import { buttonClass } from './src/button.js';
import { scaledTimeout as scaled } from './src/timeout-scale.test.support.js';
import { servePolicyPage, type PolicyPage } from '../view/dist/policy-page.test.support.js';

const read = (file: string): string => readFileSync(new URL(file, import.meta.url), 'utf8');

let browser: Browser | undefined;
let server: PolicyPage;

beforeAll(async () => {
  server = await servePolicyPage({});
  browser = await chromium.launch();
}, scaled(60_000));
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it('lets a utility passed through class win without the merge entry', async () => {
  const classes = buttonClass({ class: 'bg-danger-soft px-1' });
  expect(classes.split(' ')).toEqual(expect.arrayContaining(['sb:px-4', 'px-1']));
  const css = await compileTailwind(
    [...classes.split(' '), 'px-4'],
    [read('./tokens.css'), read('./variants.css')]
  );
  const page = await browser!.newPage();
  await page.goto(
    server.add(
      '<!doctype html><html data-theme="light"><head></head><body>' +
        `<button class="${classes}">Save</button><p class="px-4">Own</p>` +
        '<i class="bg-danger-soft"></i></body></html>',
      [css]
    )
  );
  const [button, own, want] = await page.$$eval('button, p, i', (all) =>
    all.map((element) => {
      const { backgroundColor, paddingLeft } = getComputedStyle(element);
      return { backgroundColor, paddingLeft };
    })
  );
  expect(button).toEqual({ backgroundColor: want!.backgroundColor, paddingLeft: '4px' });
  expect(own!.paddingLeft).toBe('16px');
});
