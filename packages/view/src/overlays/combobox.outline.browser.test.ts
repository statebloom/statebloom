// @vitest-environment node
//
// The highlighted `sb-combobox` row under forced colors, which override the row's background: only an
// outline still marks it. Browser Mode cannot emulate forced colors, and jsdom resolves no
// stylesheet, so this runs in a real engine against the checked-in ui `styles.css`.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';
import { overlaySource, serveFixture } from './overlay-browser.test.support.js';
import type { PolicyPage } from '../policy-page.test.support.js';

const stylesheet = readFileSync(
  resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../ui/styles.css'),
  'utf8'
);

const entry = `
import { defineCombobox } from ${overlaySource('combobox.ts')};
defineCombobox();
Object.assign(document.querySelector('sb-combobox'), {
  label: 'Assignee',
  onChange: () => {},
  options: [
    { label: 'Ada', value: 'ada' },
    { label: 'Alan', value: 'alan', disabled: true },
  ],
});
window.ready = true;
`;

let server: PolicyPage;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  server = await serveFixture(entry, '<sb-combobox></sb-combobox>', { css: stylesheet });
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto(server.url);
  await page.waitForFunction(() => 'ready' in window);
}, scaled(60_000));

afterAll(async () => {
  await browser?.close();
  await server?.close();
}, scaled(30_000));

/** Per option, whether it paints a `Highlight` outline. */
const outlined = (): Promise<boolean[]> =>
  page.evaluate(() => {
    for (const animation of document.getAnimations()) animation.finish();
    const probe = document.createElement('span');
    probe.style.color = 'Highlight';
    document.body.append(probe);
    const highlight = getComputedStyle(probe).color;
    probe.remove();
    return [...document.querySelectorAll('[role="option"]')].map((option) => {
      const style = getComputedStyle(option);
      return (
        style.outlineStyle === 'solid' &&
        style.outlineWidth === '2px' &&
        style.outlineColor === highlight
      );
    });
  });

describe('highlighted combobox row under forced colors', () => {
  it(
    'has a Highlight outline, enabled or disabled, and no other row does',
    async () => {
      await page.focus('[role="combobox"]');
      await page.keyboard.press('ArrowDown');
      expect(await outlined()).toEqual([true, false]);
      await page.keyboard.press('ArrowDown');
      expect(await outlined()).toEqual([false, true]);
    },
    scaled(30_000)
  );
});
