// @vitest-environment node
//
// 100,000 rows that are as high as their text, under a real wheel in three engines: rows that nobody has
// measured yet must come into view without moving those that are there. Then the same grid with text of
// twice the size and the spacing of WCAG 1.4.12. The page holds a window of the rows and loads others when
// `window-change` asks. The source is bundled by Vite and served from a loopback origin.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

const COUNT = 100_000;
const NOTCH = 60;

const entry = `
import { enableGrowingRows } from ${JSON.stringify(resolve(here, 'growing-rows.ts'))};
import { defineTable } from ${JSON.stringify(resolve(here, 'table-element.ts'))};
enableGrowingRows();
defineTable();
const table = document.querySelector('sb-table');
// The id of the row at a rank: in order, with rows added before all others, or turned round.
let added = 0;
let turned = false;
const total = () => ${COUNT} + added;
const idAt = (rank) => (turned ? total() - 1 - rank : rank) - added;
const rowAt = (rank) => {
  const id = idAt(rank);
  const words = 1 + ((Math.imul(id, 2654435761) >>> 0) % 23);
  return { id, text: 'Task ' + id + ' lorem'.repeat(words) };
};
let start = 0;
let end = 40;
const load = () => {
  table.start = start;
  table.count = total();
  table.rows = Array.from({ length: Math.max(0, Math.min(end, total()) - start) }, (_, i) => rowAt(start + i));
};
table.columns = [
  { key: 'text', header: 'What there is to do next and then', cell: (row) => row.text, sortable: true },
  { key: 'word', header: 'Unbreakable', cell: () => 'averylongwordwithoutanyplacetobreakit' },
];
table.rowId = (row) => 't' + row.id;
load();
table.addEventListener('window-change', ({ detail }) => {
  start = Math.min(detail.start, total());
  end = detail.end;
  load();
});
if (location.search) table.selectIndex(Number(location.search.slice(1)));
else await table.updateComplete;
const grid = table.querySelector('[role="grid"]');
const header = table.querySelector('[role="columnheader"]').parentElement;
window.change = async (what) => {
  if (what === 'insert') { added += 5; start += 5; end += 5; load(); }
  if (what === 'sort') { turned = !turned; load(); }
  if (what === 'width') table.style.width = table.style.width === '330px' ? '430px' : '330px';
  await table.updateComplete;
};
window.view = () => {
  const head = header.getBoundingClientRect();
  const box = grid.getBoundingClientRect();
  return [...grid.querySelectorAll('[data-rowindex]')]
    .map((row) => {
      const { bottom, height, top } = row.getBoundingClientRect();
      return { bottom: bottom - head.bottom, height, id: row.textContent, rank: Number(row.dataset.rowindex), top: top - head.bottom };
    })
    .filter(({ bottom, height, top }) => height > 0 && bottom > 0.5 && top < box.bottom - head.bottom - 0.5)
    .sort((a, b) => a.rank - b.rank);
};
// How soon after a scroll the list wrote the position itself, which ends the momentum of a finger. The time
// counts from when the list saw the scroll: the page hears of it after all that the list renders for it.
const { get, set } = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
let top = get.call(grid);
let seen = -Infinity;
const look = () => {
  const now = get.call(grid);
  if (now !== top) { top = now; seen = performance.now(); }
  return now;
};
const write = (scroll) => {
  look(); // a write over a scroll that the list has not seen is the soonest there is
  if (window.state) window.state.soonest = Math.min(window.state.soonest, performance.now() - seen);
  scroll();
  top = get.call(grid);
};
Object.defineProperty(grid, 'scrollTop', { get: look, set(to) { write(() => set.call(this, to)); } });
grid.scrollTo = function (options) { write(() => Element.prototype.scrollTo.call(this, options)); };
// Resolves once the list is at rest: no row has moved for longer than it waits with its correction.
window.rest = async () => {
  const shown = () => JSON.stringify(window.view());
  for (let before; before !== shown(); ) {
    before = shown();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
  }
};
window.room = () => grid.getBoundingClientRect().top + grid.clientHeight - header.getBoundingClientRect().bottom;
// What a frame moved, while recording: every row in view in two frames by the same distance.
window.record = () => {
  const state = { bent: 0, moved: 0, soonest: Infinity, stop: false };
  let before = window.view();
  const frame = () => {
    const now = window.view();
    const ways = now.flatMap(({ id, top }) => {
      const was = before.find((row) => row.id === id);
      return was ? [was.top - top] : [];
    });
    if (ways.length > 0) {
      state.moved += ways[0];
      state.bent = Math.max(state.bent, Math.max(...ways) - Math.min(...ways));
    }
    before = now;
    if (!state.stop) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  window.state = state;
};
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>growing rows fixture</title>
<link rel="stylesheet" href="/fixture.css">
<sb-table caption="Tasks" row-height="auto"></sb-table>
<script type="module" src="/bundle.js"></script>`;

const css = `
body { margin: 0; font: 1rem/1.5 sans-serif }
sb-table { width: 430px; height: 600px }
[role="gridcell"], [role="columnheader"] { padding: 0.25rem 0.5rem }
html.large { font-size: 200% }
html.spaced * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important }
`;

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-growing-rows-'));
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

interface Shown {
  readonly bottom: number;
  readonly id: string;
  readonly rank: number;
  readonly top: number;
}
interface Fixture {
  change(what: string): Promise<void>;
  record(): void;
  rest(): Promise<void>;
  room(): number;
  state: { bent: number; moved: number; soonest: number; stop: boolean };
  view(): Shown[];
}
const inPage = <T>(page: Page, read: (fixture: Fixture) => T | Promise<T>): Promise<T> =>
  page.evaluate(`(${read.toString()})(globalThis)`) as Promise<T>;
const view = (page: Page): Promise<Shown[]> => inPage(page, (fixture) => fixture.view());
const rest = (page: Page): Promise<void> => inPage(page, (fixture) => fixture.rest());

let server: PolicyPage;
let browser: Browser | undefined;

beforeAll(async () => {
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': await bundle(),
    '/fixture.css': css,
  });
}, scaled(60_000));
afterEach(async () => {
  await browser?.close();
  browser = undefined;
});
afterAll(() => server?.close());

async function open(type: BrowserType, query = ''): Promise<Page> {
  browser = await type.launch();
  const page = await browser.newPage({ viewport: { height: 900, width: 800 } });
  await page.goto(`${server.url}${query}`);
  await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  return page;
}

/** The row at `rank` is wholly in view, and the rows leave no part of the grid empty. */
async function expectShown(page: Page, rank: number): Promise<void> {
  const rows = await view(page);
  const room = await inPage(page, (fixture) => fixture.room());
  const row = rows.find((shown) => shown.rank === rank);
  expect(row, `row ${rank} is in view`).toBeDefined();
  expect(row!.top).toBeGreaterThanOrEqual(-1);
  expect(row!.bottom).toBeLessThanOrEqual(room + 1);
  expect(rows[0]!.top).toBeLessThanOrEqual(1);
  expect(rows.at(-1)!.bottom).toBeGreaterThanOrEqual(room - 1);
}

const engines = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
] as const;

describe.each(engines)('rows that grow in %s', (_name, type) => {
  it(
    'move by the wheel only, into rows never measured',
    async () => {
      const page = await open(type);
      await page.evaluate(
        (rank) => document.querySelector('sb-table')!.selectIndex(rank),
        COUNT * 0.7
      );
      await rest(page);
      await page.mouse.move(150, 300);
      for (const what of ['nothing', 'insert', 'sort', 'width']) {
        const before = await view(page);
        await page.evaluate((change) => (globalThis as unknown as Fixture).change(change), what);
        await rest(page);
        // What stays in place: every row when some are added above, else the first that is whole.
        const after = await view(page);
        const first = before.find(({ top }) => top >= 0)!;
        if (what === 'sort') expect(after.map(({ rank }) => rank)).toContain(first.rank);
        else {
          const kept = after.find(({ id }) => id === first.id)!;
          expect(Math.abs(kept.top - first.top), what).toBeLessThanOrEqual(1);
          expect(kept.rank - first.rank).toBe(what === 'insert' ? 5 : 0);
        }
        for (const notch of [NOTCH, -NOTCH, -NOTCH, NOTCH]) {
          await inPage(page, (fixture) => fixture.record());
          for (let i = 0; i < 20; i++) {
            await page.mouse.wheel(0, notch);
            // Once for as long as the list takes to correct `scrollTop`. Else as a user turns a wheel, also with
            // pauses in which it must not: WebKit loses a turn that comes with the write.
            if (i === 9 && notch > 0) await rest(page);
            else await page.waitForTimeout(i % 4 === 3 ? 110 + 3 * i : 40);
          }
          // The browser scrolls in its own time after the last notch.
          await expect
            .poll(
              async () => Math.abs((await inPage(page, ({ state }) => state.moved)) - 20 * notch),
              { message: `${what}, ${notch}`, timeout: scaled(10_000) }
            )
            .toBeLessThanOrEqual(1);
          const { bent, moved, soonest } = await inPage(page, (fixture) => {
            fixture.state.stop = true;
            return fixture.state;
          });
          // The list waits a second after a scroll, and the clock of a page may be some milliseconds off.
          expect(soonest, 'no write during a scroll').toBeGreaterThan(990);
          if (notch > 0) expect(soonest, 'a write in the pause').toBeLessThan(Infinity);
          expect(bent, `${what}, ${notch}: rows in view move together`).toBeLessThanOrEqual(1);
          expect(Math.abs(moved - 20 * notch), `${what}, ${notch}`).toBeLessThanOrEqual(1);
        }
      }
    },
    scaled(90_000)
  );

  it(
    'reach the first row by the wheel, however wrong the heights above were taken to be',
    async () => {
      const page = await open(type);
      await page.evaluate(() => document.querySelector('sb-table')!.selectIndex(40));
      await page.waitForTimeout(300);
      await page.mouse.move(150, 300);
      // Never a pause that lets the list correct itself, but for the time the page needs.
      for (let i = 0; i < 90; i++) {
        await page.mouse.wheel(0, -NOTCH);
        await page.waitForTimeout(40);
      }
      await expectShown(page, 0);
    },
    scaled(60_000)
  );

  it(
    'show the selected one of 100,000 rows, also right after mounting',
    async () => {
      for (const rank of [0, COUNT / 2, COUNT - 1]) {
        const page = await open(type, `?${rank}`);
        await page.waitForTimeout(300);
        await expectShown(page, rank);
        for (const next of [COUNT - 1, 0, COUNT / 2]) {
          await page.evaluate((to) => document.querySelector('sb-table')!.selectIndex(to), next);
          await page.waitForTimeout(300);
          await expectShown(page, next);
        }
        await browser!.close();
      }
    },
    scaled(90_000)
  );

  it(
    'show all text at 200% and with the spacing of WCAG 1.4.12',
    async () => {
      const page = await open(type);
      for (const look of ['large', 'large spaced', 'spaced', '']) {
        await page.evaluate((name) => (document.documentElement.className = name), look);
        await page.waitForTimeout(300);
        const cut = await page.evaluate(() => {
          const grid = document.querySelector('[role="grid"]')!;
          const rows = [...grid.querySelectorAll('[role="row"]')].filter(
            (row) => row.getBoundingClientRect().height > 0
          );
          let texts = 0;
          const found = rows.flatMap((row) => {
            const rowBox = row.getBoundingClientRect();
            return [...row.children].flatMap((cell) => {
              const box = cell.getBoundingClientRect();
              const range = document.createRange();
              range.selectNodeContents(cell);
              return [...range.getClientRects()]
                .filter(({ width }) => width > 0)
                .filter((rect) => {
                  texts += 1;
                  return (
                    rect.left < box.left - 1 ||
                    rect.right > box.right + 1 ||
                    rect.top < Math.max(box.top, rowBox.top) - 1 ||
                    rect.bottom > Math.min(box.bottom, rowBox.bottom) + 1
                  );
                })
                .map(() => cell.textContent);
            });
          });
          return {
            found,
            header: grid.querySelector('[role="columnheader"]')!.clientHeight,
            texts,
          };
        });
        expect(cut.found, look).toEqual([]);
        expect(cut.texts).toBeGreaterThan(20);
        // The header has more than one line.
        expect(cut.header).toBeGreaterThan(48);
        const rows = await view(page);
        rows.slice(1).forEach(({ top }, i) => {
          expect(Math.abs(top - rows[i]!.bottom)).toBeLessThanOrEqual(1);
        });
        await expectShown(page, 0);
      }
    },
    scaled(60_000)
  );
});
