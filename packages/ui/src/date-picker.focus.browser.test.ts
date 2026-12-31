// @vitest-environment node
//
// `<sb-date-picker>`'s calendar popup is a modal-ish `role="dialog"`: Tab and Shift+Tab wrap at its
// first and last control instead of leaving it open over the page, and Escape closes it wherever
// focus is, including on `<body>` after a click on the dialog's own text. Driven with real key
// presses, since jsdom has no sequential focus navigation and no real focus model. The date-picker
// source is bundled by Vite and served from a loopback origin. WebKit is left out of the keyboard
// cases: its Tab skips buttons unless the platform's full keyboard access is on.
//
// The mouse cases serve the picker inside `<main tabindex="-1">` (`/in-main`) and run in WebKit too.
// A click on something inside that takes no focus moves focus to that focusable ancestor: the
// dialog's text in every engine, and in Safari the month and Clear buttons, since macOS WebKit does
// not focus a clicked button. The cases reproduce that with the heading, and with `main.focus()` for
// a button, because Playwright's WebKit on Linux focuses a clicked button as Chromium does.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AxeBuilder } from '@axe-core/playwright';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const pickerPath = resolve(here, 'date-picker.ts');
// The entry file lives in a temp directory, which has no `node_modules`, so the icon registry comes
// in by path (the same built module the date-picker's own `@statebloom/view` import resolves to).
const viewPath = resolve(here, '../../view/dist/index.js');

// A range picker, so the dialog holds month buttons, the day grid, four presets and Clear: seven
// Tab stops that are not all of one kind.
const entry = `
import { html, registerIcons } from ${JSON.stringify(viewPath)};
import { defineDatePicker } from ${JSON.stringify(pickerPath)};
registerIcons({
  ArrowLeft: { directional: true, fragment: html\`<path d="M15 18l-6-6 6-6" />\` },
  ArrowRight: { directional: true, fragment: html\`<path d="M9 18l6-6-6-6" />\` },
  Calendar: html\`<rect x="3" y="4" width="18" height="18" rx="2" />\`,
});
defineDatePicker();
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>date-picker focus fixture</title>
<button id="before">Before</button>
<sb-date-picker id="picker" label="Report period" mode="range"></sb-date-picker>
<button id="after">After</button>
<script type="module" src="/bundle.js"></script>`;

const fixtureInMain = fixture
  .replace('<button id="before">', '<main id="main" tabindex="-1">\n<button id="before">')
  .replace('<script type="module"', '</main>\n<script type="module"');

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-date-picker-')), 'entry.ts');
  writeFileSync(entryFile, entry);
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: here,
    build: { write: false, target: 'esnext', minify: false, rollupOptions: { input: entryFile } },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
    'output' in r ? r.output : []
  );
  const chunk = outputs.find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  return chunk.code;
}

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
];

let server: PolicyPage;

beforeAll(async () => {
  const code = await bundle();
  server = await servePolicyPage({ '/': fixture, '/bundle.js': code, '/in-main': fixtureInMain });
}, scaled(60_000));

afterAll(() => server?.close());

// Where focus is: `dialog:<name>` for a control inside the popup, else the focused element's id.
const where = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) return '<body>';
    if (active.closest('[data-date-picker-dialog]') === null) return active.id || active.localName;
    const name =
      active.getAttribute('aria-label') ??
      active.getAttribute('data-date') ??
      active.textContent?.trim() ??
      '';
    return `dialog:${name}`;
  });

const isOpen = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.querySelector('[data-date-picker-dialog]') !== null);

describe.each(engines)('sb-date-picker dialog focus in %s', (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext();
  }, scaled(60_000));

  afterAll(async () => {
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  // A fresh page with the calendar opened from the keyboard: focus is on the grid's day.
  beforeEach(async () => {
    page = await context!.newPage();
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
    await page.focus('#picker [data-date-picker-trigger]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-date-picker-dialog]');
    await page.waitForFunction(
      () => document.activeElement?.hasAttribute('data-date-picker-day') === true
    );
  });

  afterEach(async () => {
    await page?.close().catch(() => undefined);
  });

  it('Tab cycles through the dialog and never leaves it', async () => {
    const seen: string[] = [];
    // Two full turns of the seven Tab stops.
    for (let press = 0; press < 16; press += 1) {
      await page.keyboard.press('Tab');
      seen.push(await where(page));
    }
    expect(seen.every((at) => at.startsWith('dialog:'))).toBe(true);
    expect(await isOpen(page)).toBe(true);
    // It visits both ends: the first control (Previous month) and the last (Clear).
    expect(seen).toContain('dialog:Previous month');
    expect(seen).toContain('dialog:Clear');
  });

  it('Tab from the last control wraps to the first, and Shift+Tab from the first to the last', async () => {
    await page.focus('[data-date-picker-clear]');
    await page.keyboard.press('Tab');
    expect(await where(page)).toBe('dialog:Previous month');
    await page.keyboard.press('Shift+Tab');
    expect(await where(page)).toBe('dialog:Clear');
    expect(await isOpen(page)).toBe(true);
  });

  it('Escape closes the dialog and returns focus to the trigger', async () => {
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    expect(await isOpen(page)).toBe(false);
    expect(await where(page)).toBe(
      await page.evaluate(() => document.querySelector('[data-date-picker-trigger]')!.id)
    );
  });

  it('Escape still closes it after a click on the dialog text left focus on <body>', async () => {
    await page.click('[data-date-picker-dialog] h2');
    expect(await where(page)).toBe('<body>');
    await page.keyboard.press('Escape');
    expect(await isOpen(page)).toBe(false);
    expect(
      await page.evaluate(() => document.activeElement?.hasAttribute('data-date-picker-trigger'))
    ).toBe(true);
  });

  it('Tab with nothing focused enters the dialog instead of the page', async () => {
    await page.click('[data-date-picker-dialog] h2');
    expect(await where(page)).toBe('<body>');
    await page.keyboard.press('Tab');
    expect(await where(page)).toBe('dialog:Previous month');
    expect(await isOpen(page)).toBe(true);
  });

  it('closes when focus moves to a control outside the picker', async () => {
    await page.focus('#after');
    expect(await isOpen(page)).toBe(false);
    expect(await where(page)).toBe('after');
  });
});

describe.each([...engines, ['webkit', webkit] as const])(
  'sb-date-picker inside a focusable ancestor, with the mouse, in %s',
  (_name, type) => {
    let browser: Browser | undefined;
    let context: BrowserContext | undefined;
    let page: Page;

    beforeAll(async () => {
      browser = await type.launch();
      context = await browser.newContext();
    }, scaled(60_000));

    afterAll(async () => {
      await context?.close().catch(() => undefined);
      await browser?.close().catch(() => undefined);
    }, scaled(30_000));

    // A fresh page with the calendar opened by a click on its trigger.
    beforeEach(async () => {
      page = await context!.newPage();
      await page.goto(`${server.url}in-main`);
      await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
      await page.click('#picker [data-date-picker-trigger]');
      await page.waitForSelector('[data-date-picker-dialog]');
    });

    afterEach(async () => {
      await page?.close().catch(() => undefined);
    });

    it('stays open when a press on Next month hands focus to the ancestor, and the month changes', async () => {
      const heading = page.locator('[data-date-picker-dialog] h2');
      const before = await heading.textContent();
      // What Safari does on a mousedown on "Next month".
      await page.evaluate(() => document.getElementById('main')!.focus());
      expect(await where(page)).toBe('main');
      expect(await isOpen(page)).toBe(true);
      await page.click('[data-date-picker-dialog] [aria-label="Next month"]');
      expect(await isOpen(page)).toBe(true);
      expect(await heading.textContent()).not.toBe(before);
    });

    it('stays open after a click on the dialog text, and Escape then closes it', async () => {
      await page.click('[data-date-picker-dialog] h2');
      expect(await where(page)).toBe('main');
      expect(await isOpen(page)).toBe(true);
      await page.keyboard.press('Escape');
      expect(await isOpen(page)).toBe(false);
      expect(
        await page.evaluate(() => document.activeElement?.hasAttribute('data-date-picker-trigger'))
      ).toBe(true);
    });

    it('closes on a click outside it', async () => {
      await page.click('#after');
      expect(await isOpen(page)).toBe(false);
    });
  }
);

describe.each([...engines, ['webkit', webkit] as const])(
  'sb-date-picker calendar semantics in %s',
  (_name, type) => {
    let browser: Browser | undefined;
    let context: BrowserContext | undefined;
    let page: Page;

    beforeAll(async () => {
      browser = await type.launch();
      context = await browser.newContext();
    }, scaled(60_000));

    afterAll(async () => {
      await context?.close().catch(() => undefined);
      await browser?.close().catch(() => undefined);
    }, scaled(30_000));

    // A fresh page with an invalid range picker, its calendar opened from the keyboard.
    beforeEach(async () => {
      page = await context!.newPage();
      await page.goto(server.url);
      await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
      await page.evaluate(() => {
        Object.assign(document.getElementById('picker')!, {
          errorMessage: 'Pick a later period.',
          invalid: true,
          label: 'Report period',
          locale: 'en-US',
          mode: 'range',
          value: ['2026-06-20', '2026-06-24'],
        });
      });
      await page.focus('#picker [data-date-picker-trigger]');
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        () => document.activeElement?.hasAttribute('data-date-picker-day') === true
      );
    });

    afterEach(async () => {
      await page?.close().catch(() => undefined);
    });

    it('arrows between gridcells of a range', async () => {
      await page.keyboard.press('ArrowRight');
      expect(await where(page)).toBe('dialog:Sunday, June 21, 2026');
      expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe(
        'gridcell'
      );
    });

    it('passes axe with an open range grid and an invalid trigger', async () => {
      // The fixture is a bare component page, so the page-level rules do not apply to it. It has no
      // frames, so legacy mode finds the same without loading axe into a second, blank page.
      const { violations } = await new AxeBuilder({ page })
        .include('#picker')
        .setLegacyMode()
        .analyze();
      expect(violations.map((violation) => violation.id)).toEqual([]);
    });
  }
);

describe.each([...engines, ['webkit', webkit] as const])(
  'sb-date-picker typed entry, left with the mouse, in %s',
  (_name, type) => {
    let browser: Browser | undefined;

    beforeAll(async () => {
      browser = await type.launch();
    }, scaled(60_000));

    afterAll(async () => {
      await browser?.close().catch(() => undefined);
    }, scaled(30_000));

    it.each(['single', 'range'])(
      'a button below gets its click, and the message comes after it (%s)',
      async (mode) => {
        const page = await browser!.newPage();
        await page.goto(server.url);
        await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
        await page.evaluate((kind) => {
          Object.assign(document.getElementById('picker')!, { mode: kind, textEntry: true });
          document.getElementById('after')!.addEventListener('click', (event) => {
            (event.currentTarget as HTMLElement).textContent = 'Clicked';
          });
        }, mode);
        await page.locator('[data-date-picker-input]').first().click();
        await page.keyboard.type('nonsense');
        const after = page.locator('#after');
        const box = (await after.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        // The form knows at once.
        await expect
          .poll(() =>
            page.$eval(
              '#picker',
              (el) => (el as HTMLElement & { validity: ValidityState }).validity.valid
            )
          )
          .toBe(false);
        expect(await page.locator('[data-date-picker-error]').count()).toBe(0);
        expect((await after.boundingBox())!.y).toBe(box.y);
        await page.mouse.up();
        await page.waitForSelector('[data-date-picker-error]');
        expect(await after.textContent()).toBe('Clicked');
        expect((await after.boundingBox())!.y).toBeGreaterThan(box.y);
        await page.close();
      }
    );
  }
);
