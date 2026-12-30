// @vitest-environment node
//
// A table of 5,000,000 rows under a real wheel, real keys and the scrollbar, in three engines and on a
// Chromium with two device pixels to a CSS pixel. No engine lays out an element as high as these rows
// (virtual-list-scroll.ts), so the list keeps its own position. The page holds a window of the rows and loads
// others when `window-change` asks, as an application does. The source is bundled by Vite and served from
// a loopback origin.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContextOptions,
  type BrowserType,
  type LaunchOptions,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

const COUNT = 5_000_000;
const ROW = 32;

const entry = `
import { defineTable } from ${JSON.stringify(resolve(here, 'table-element.ts'))};
defineTable();
const table = document.querySelector('sb-table');
table.style.height = new URLSearchParams(location.search).get('height') + 'px';
const load = (start, end) => {
  const from = Math.min(start, ${COUNT});
  table.start = from;
  table.rows = Array.from({ length: Math.min(end, ${COUNT}) - from }, (_, i) => ({ rank: from + i }));
};
table.columns = [{ key: 'title', header: 'Task', cell: (row) => 'Task ' + row.rank }];
table.rowId = (row) => 't' + row.rank;
table.count = ${COUNT};
load(0, 60);
window.asked = null;
table.addEventListener('window-change', ({ detail }) => {
  window.asked = detail;
  load(detail.start, detail.end);
});
await table.updateComplete;
const grid = table.querySelector('[role="grid"]');
const header = table.querySelector('[role="columnheader"]').parentElement;
// The rows in view by rank, and how far the first is above the header's lower edge.
window.view = () => {
  const box = grid.getBoundingClientRect();
  const head = header.getBoundingClientRect();
  const rows = [...grid.querySelectorAll('[data-rowindex]')]
    .map((row) => ({ rank: Number(row.dataset.rowindex), row, rect: row.getBoundingClientRect() }))
    .filter(({ rect }) => rect.height > 0 && rect.bottom > head.bottom + 0.5 && rect.top < box.bottom - 0.5)
    .sort((a, b) => a.rank - b.rank);
  const whole = rows.filter(({ rect }) => rect.top > head.bottom - 1 && rect.bottom < box.bottom + 1);
  return {
    asked: window.asked,
    cursor: table.querySelector('[data-cursor]')?.textContent ?? null,
    header: head.top - box.top,
    labels: rows.every(({ rank, row }) =>
      row.getAttribute('aria-rowindex') === String(rank + 2) && row.textContent === 'Task ' + rank),
    offset: rows.length === 0 ? null : rows[0].rank * ${ROW} + head.bottom - rows[0].rect.top,
    rowCount: grid.getAttribute('aria-rowcount'),
    whole: whole.map(({ rank }) => rank),
  };
};
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>long table fixture</title>
<link rel="stylesheet" href="/fixture.css">
<sb-table caption="Tasks" row-height="${ROW}"></sb-table>
<script type="module" src="/bundle.js"></script>`;

// Chromium and WebKit draw a scrollbar with a style of its own beside the content, on a Mac as well.
const css = `
body { margin: 0 }
sb-table { width: 400px }
::-webkit-scrollbar { width: 16px }
::-webkit-scrollbar-thumb { background: #888; min-height: 30px }
`;

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-virtual-list-scroll-'));
  try {
    const entryFile = join(dir, 'entry.ts');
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
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

interface View {
  readonly asked: { readonly end: number; readonly start: number } | null;
  readonly cursor: string | null;
  readonly header: number;
  readonly labels: boolean;
  /** How far the rows are scrolled, from where the first one in view is drawn. */
  readonly offset: number | null;
  readonly rowCount: string;
  /** The ranks of the rows that are wholly in view. */
  readonly whole: readonly number[];
}
declare global {
  var ready: boolean | undefined;
  var view: () => View;
}

interface Engine {
  readonly context?: BrowserContextOptions;
  /** What the drag of the scrollbar is launched with, where that is not `launch`. */
  readonly drag?: LaunchOptions;
  readonly launch: LaunchOptions;
  readonly name: string;
  readonly ratio: number;
  readonly type: BrowserType;
}
const SCROLLBARS = ['--hide-scrollbars'];
const engines: readonly Engine[] = [
  { launch: { ignoreDefaultArgs: SCROLLBARS }, name: 'chromium', ratio: 1, type: chromium },
  {
    // Playwright hides the scrollbars of a headless Firefox with a style no page can undo, so the thumb is
    // dragged in a window. On Linux that needs a display (`xvfb-run`). Half a device pixel to a CSS pixel
    // makes the high grid fit the screen: the thumb does not follow the mouse outside the window.
    drag: {
      firefoxUserPrefs: {
        'layout.css.devPixelsPerPx': '0.5',
        'ui.useOverlayScrollbars': 0,
        'widget.gtk.overlay-scrollbars.enabled': false,
      },
      headless: false,
    },
    launch: {},
    name: 'firefox',
    ratio: 1,
    type: firefox,
  },
  { launch: {}, name: 'webkit', ratio: 1, type: webkit },
  // `deviceScaleFactor` only makes the page believe it: the limit of Chromium does not move with it.
  {
    context: { viewport: null },
    launch: {
      args: ['--force-device-scale-factor=2', '--window-size=900,1700'],
      ignoreDefaultArgs: SCROLLBARS,
    },
    name: 'chromium with two device pixels to a CSS pixel',
    ratio: 2,
    type: chromium,
  },
];

let server: PolicyPage;

beforeAll(async () => {
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': await bundle(),
    '/fixture.css': css,
  });
}, scaled(60_000));

afterAll(() => server?.close());

/** The page with its grid `height` pixels high. */
async function open(
  browser: Browser,
  context: BrowserContextOptions | undefined,
  height: number
): Promise<Page> {
  const page = await (
    await browser.newContext(context ?? { viewport: { height: 1500, width: 800 } })
  ).newPage();
  await page.goto(`${server.url}?height=${height}`);
  await page.waitForFunction(() => globalThis.ready === true);
  return page;
}

const view = (page: Page): Promise<View> => page.evaluate(() => globalThis.view());

/** Longer than the list waits with the late correction, away from the ends and near them. */
const CORRECTED = 1200;
const CORRECTED_NEAR_END = 300;

/** Waits until the list is quiet and shows loaded rows. Real time: the engine's own scrolling is under test, and
 * it follows no clock of the page. */
async function settled(page: Page, wait = CORRECTED_NEAR_END): Promise<View> {
  await page.waitForTimeout(wait);
  await expect.poll(async () => (await view(page)).labels).toBe(true);
  return view(page);
}

/** The list shows the row at `rank` under its header, with what assistive technology and the page need. */
async function expectShown(page: Page, rank: number): Promise<void> {
  const seen = await settled(page);
  expect(seen.whole).toContain(rank);
  expect(seen.header).toBeCloseTo(0, 0);
  expect(seen.rowCount).toBe(String(COUNT + 1));
  expect(seen.asked!.start).toBeLessThanOrEqual(seen.whole[0]!);
  expect(seen.asked!.end).toBeGreaterThan(seen.whole.at(-1)!);
}

const select = (page: Page, rank: number): Promise<void> =>
  page.evaluate((to) => document.querySelector('sb-table')!.selectIndex(to), rank);

/** Where the thumb is held, from its upper end. */
const GRAB = 10;

/** Holds the thumb of the scrollbar in a grid at its start. The function drags it to `y` in the grid. */
async function grabThumb(page: Page): Promise<(y: number) => Promise<void>> {
  const box = (await page.locator('sb-table [role="grid"]').boundingBox())!;
  const x = box.x + box.width - 6;
  await page.mouse.move(x, box.y + GRAB);
  await page.mouse.down();
  return (y) => page.mouse.move(x, box.y + y, { steps: 5 });
}

describe.each(engines)('5,000,000 rows in $name', ({ context, drag, launch, ratio, type }) => {
  const LAST = COUNT - 1;
  const MIDDLE = COUNT / 2;

  it.each([600, 1400])(
    'reaches every part of a grid %i px high',
    async (height) => {
      const browser = await type.launch(launch);
      try {
        const page = await open(browser, context, height);
        expect(await page.evaluate(() => devicePixelRatio)).toBe(ratio);

        // From code.
        for (const rank of [LAST, MIDDLE, 0]) {
          await select(page, rank);
          await expectShown(page, rank);
        }

        // The keys.
        const grid = page.locator('sb-table [role="grid"]');
        await grid.focus();
        await page.keyboard.press('End');
        await expectShown(page, LAST);
        expect((await view(page)).cursor).toBe(`Task ${LAST}`);
        await page.keyboard.press('PageUp');
        await page.keyboard.press('PageDown');
        await expectShown(page, LAST);
        await page.keyboard.press('Home');
        await expectShown(page, 0);
        await page.keyboard.press('PageDown');
        const rowsPerPage = Math.floor(height / ROW - 1); // one is the header
        await expectShown(page, rowsPerPage);
        await select(page, MIDDLE);
        await page.keyboard.press('PageDown');
        await expectShown(page, MIDDLE + rowsPerPage);
      } finally {
        await browser.close();
      }
    },
    scaled(90_000)
  );

  it.each([600, 1400])(
    'follows the thumb of the scrollbar in a grid %i px high',
    async (height) => {
      const browser = await type.launch(drag ?? launch);
      try {
        const page = await open(browser, context, height);

        // Held at the middle and at the end for longer than the late correction waits.
        const dragTo = await grabThumb(page);
        const quarter = height / 4;
        await dragTo(quarter);
        await settled(page);
        // How far the thumb can go depends on its length, which every engine chooses.
        const share = await page
          .locator('sb-table [role="grid"]')
          .evaluate((el) => el.scrollTop / (el.scrollHeight - el.clientHeight));
        const half = Math.round(GRAB + (quarter - GRAB) / share / 2);
        await dragTo(half);
        const middle = await settled(page, CORRECTED);
        // One pixel of the thumb is some thousand rows.
        expect(middle.whole[0]).toBeGreaterThan(MIDDLE * 0.9);
        expect(middle.whole[0]).toBeLessThan(MIDDLE * 1.1);
        expect(middle.header).toBeCloseTo(0, 0);
        // The pixel after it moves on by a pixel's worth of rows, and back again.
        await dragTo(half + 1);
        const next = await settled(page);
        expect(next.whole[0]! - middle.whole[0]!).toBeGreaterThan(COUNT / height / 4);
        await dragTo(height + 60);
        await expectShown(page, LAST);
        await dragTo(-60);
        await expectShown(page, 0);
        await page.mouse.up();
        await expectShown(page, 0);
      } finally {
        await browser.close();
      }
    },
    scaled(90_000)
  );

  it.each([600, 1400])(
    'moves by the pixels of the wheel in a grid %i px high',
    async (height) => {
      const browser = await type.launch(launch);
      try {
        const page = await open(browser, context, height);
        await page.mouse.move(150, 300);

        for (const [from, notch] of [
          [0, 96],
          [MIDDLE, 96],
          [MIDDLE, -96],
          [LAST, -96],
        ] as const) {
          await select(page, from);
          const before = await settled(page);
          expect(before.whole).toContain(from);
          await page.evaluate(() => {
            const state = { seen: [] as number[], stop: false };
            Object.assign(globalThis, { state });
            const frame = (): void => {
              const { offset } = globalThis.view();
              if (offset !== null) state.seen.push(offset);
              if (!state.stop) requestAnimationFrame(frame);
            };
            frame();
          });
          for (let i = 0; i < 10; i++) {
            await page.mouse.wheel(0, notch);
            // Sometimes long enough for the late correction to come between two notches.
            const pause = from === MIDDLE ? CORRECTED : CORRECTED_NEAR_END;
            await page.waitForTimeout(i % 5 === 4 ? pause : 30);
          }
          const after = await settled(page);
          expect(after.offset! - before.offset!).toBeCloseTo(10 * notch, 0);
          // No frame showed the rows anywhere but on the way.
          const seen = await page.evaluate(() => {
            const { state } = globalThis as unknown as { state: { seen: number[]; stop: boolean } };
            state.stop = true;
            return state.seen;
          });
          const way = seen.map((offset) => (offset - before.offset!) * Math.sign(notch));
          expect(Math.min(...way)).toBeGreaterThan(-1);
          expect(Math.max(...way)).toBeLessThan(961);
          expect(way.every((at, i) => i === 0 || at > way[i - 1]! - 1)).toBe(true);
        }

        // The wheel reaches the first and the last row, and stays there.
        for (const [from, end, notch] of [
          [20, 0, -96],
          [LAST - 20, LAST, 96],
        ] as const) {
          await select(page, from);
          await settled(page);
          for (let i = 0; i < 12; i++) await page.mouse.wheel(0, notch);
          await expectShown(page, end);
        }
      } finally {
        await browser.close();
      }
    },
    scaled(90_000)
  );
});
