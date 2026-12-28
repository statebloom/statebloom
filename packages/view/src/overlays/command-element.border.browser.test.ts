// @vitest-environment node
//
// The command list's row buttons on a page with no CSS reset: the prebuilt ui stylesheet ships no
// preflight, so only the element's own classes remove the browser's `outset` button border. jsdom
// resolves no stylesheet, so this runs in a real engine against the checked-in `styles.css`.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';
import { overlaySource, serveFixture } from './overlay-browser.test.support.js';
import type { PolicyPage } from '../policy-page.test.support.js';

const stylesheet = ['styles.css', 'themes/catppuccin.css']
  .map((file) =>
    readFileSync(resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../ui', file), 'utf8')
  )
  .join('\n');

const entry = `
import { defineCommand } from ${overlaySource('command-element.ts')};
defineCommand();
Object.assign(document.getElementById('palette'), {
  label: 'Commands',
  items: ['one', 'two', 'three'].map((id) => ({ id, label: id })),
});
Object.assign(document.getElementById('disabled'), {
  label: 'Unavailable commands',
  items: ['four', 'five'].map((id) => ({
    id, label: id, disabled: true, shortcut: 'K', group: 'Group',
  })),
});
window.ready = true;
`;

let server: PolicyPage;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  server = await serveFixture(
    entry,
    '<sb-command id="palette"></sb-command><sb-command id="disabled"></sb-command>',
    { css: stylesheet }
  );
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.goto(server.url);
  await page.waitForFunction(() => 'ready' in window);
}, scaled(60_000));

afterAll(async () => {
  await browser?.close();
  await server?.close();
}, scaled(30_000));

describe('command row borders without a CSS reset', () => {
  it.each(['light', 'dark', 'high-contrast'])(
    'draws no button border, and keeps the divider and active row, in the %s theme',
    async (theme) => {
      const painted = await page.evaluate((name) => {
        document.documentElement.dataset.theme = name;
        const buttons = [...document.querySelectorAll('#palette [role="gridcell"]')];
        // The row background transitions; read its end state.
        for (const animation of document.getAnimations()) animation.finish();
        const divider = getComputedStyle(document.querySelector('[role="row"]')!);
        return {
          borders: buttons.map((button) => getComputedStyle(button).borderStyle),
          backgrounds: buttons.map((button) => getComputedStyle(button).backgroundColor),
          dividerStyle: divider.borderBottomStyle,
          dividerWidth: Number.parseFloat(divider.borderBottomWidth),
        };
      }, theme);
      expect(painted.borders).toEqual(['none', 'none', 'none']);
      expect(painted.dividerStyle).toBe('solid');
      expect(painted.dividerWidth).toBeGreaterThan(0);
      expect(painted.backgrounds[0]).not.toBe(painted.backgrounds[1]);
    },
    scaled(30_000)
  );
});

describe('active command row under forced colors', () => {
  it(
    'has a Highlight outline, and no other row does',
    async () => {
      await page.emulateMedia({ forcedColors: 'active' });
      const outlined = await page.evaluate(() => {
        for (const animation of document.getAnimations()) animation.finish();
        const probe = document.createElement('span');
        probe.style.color = 'Highlight';
        document.body.append(probe);
        const highlight = getComputedStyle(probe).color;
        probe.remove();
        return [...document.querySelectorAll('#palette [role="gridcell"]')].map((row) => {
          const style = getComputedStyle(row);
          return (
            style.outlineStyle === 'solid' &&
            style.outlineWidth === '2px' &&
            style.outlineColor === highlight
          );
        });
      });
      await page.emulateMedia({ forcedColors: null });
      expect(outlined).toEqual([true, false, false]);
    },
    scaled(30_000)
  );
});

describe('disabled command rows', () => {
  it.each([
    'light',
    'dark',
    'high-contrast',
    'dark-high-contrast',
    'latte',
    'frappe',
    'macchiato',
    'mocha',
  ])(
    'strikes and mutes text without opacity and stays at 3:1, active or not, in the %s theme',
    async (theme) => {
      const rows = await page.evaluate((name) => {
        document.documentElement.dataset.theme = name;
        for (const animation of document.getAnimations()) animation.finish();
        const context = document.createElement('canvas').getContext('2d')!;
        const luminance = (backdrop: string, color: string): number => {
          context.fillStyle = backdrop;
          context.fillRect(0, 0, 1, 1);
          context.fillStyle = color;
          context.fillRect(0, 0, 1, 1);
          const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((channel) => {
            const value = channel / 255;
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        };
        return [...document.querySelectorAll<HTMLElement>('#disabled [role="gridcell"]')].map(
          (button) => {
            const own = getComputedStyle(button).backgroundColor;
            // A resting row is transparent over the results box.
            const box = getComputedStyle(button.closest('[role="grid"]')!).backgroundColor;
            context.fillStyle = box;
            context.fillRect(0, 0, 1, 1);
            context.fillStyle = own;
            context.fillRect(0, 0, 1, 1);
            const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
            const backdrop = `rgb(${r} ${g} ${b})`;
            const behind = luminance(backdrop, backdrop);
            return {
              line: getComputedStyle(button).textDecorationLine,
              opacity: getComputedStyle(button).opacity,
              contrasts: [button, ...button.querySelectorAll('span, kbd')].map((part) => {
                const text = luminance(backdrop, getComputedStyle(part).color);
                return (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05);
              }),
            };
          }
        );
      }, theme);
      expect(rows.map((row) => row.opacity)).toEqual(['1', '1']);
      expect(rows.map((row) => row.line)).toEqual(['line-through', 'line-through']);
      for (const contrast of rows.flatMap((row) => row.contrasts)) {
        expect(contrast).toBeGreaterThanOrEqual(3);
      }
    },
    scaled(30_000)
  );

  it.each(['none', 'active'] as const)(
    'is struck through, with forced colors: %s',
    async (forcedColors) => {
      await page.emulateMedia({ forcedColors });
      const painted = await page.evaluate(() => {
        for (const animation of document.getAnimations()) animation.finish();
        const probe = document.createElement('span');
        probe.style.color = 'GrayText';
        document.body.append(probe);
        const gray = getComputedStyle(probe).color;
        probe.remove();
        const read = (id: string) => {
          const style = getComputedStyle(document.querySelector(`${id} [role="gridcell"]`)!);
          return { line: style.textDecorationLine, gray: style.color === gray };
        };
        return { disabled: read('#disabled'), enabled: read('#palette') };
      });
      await page.emulateMedia({ forcedColors: null });
      expect(painted.disabled).toEqual({ line: 'line-through', gray: forcedColors === 'active' });
      expect(painted.enabled).toEqual({ line: 'none', gray: false });
    },
    scaled(30_000)
  );
});
