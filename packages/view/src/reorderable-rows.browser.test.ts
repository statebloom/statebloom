// @vitest-environment node
//
// Dragging the rows of `<sb-table>` with real input: a mouse in three engines, a finger through the DevTools
// protocol in Chromium. The list renders the rows in view alone, so most of this is about a row in the hand that is
// far from where its rank is, and about hosts that show other rows meanwhile.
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
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { servePolicyPage, type PolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

/** The page: a table of as many rows as the address says, which answers a move as `fixture.answer` says. */
const entry = `
import { enableGrowingRows } from ${JSON.stringify(resolve(here, 'growing-rows.ts'))};
import { enableReorderableRows } from ${JSON.stringify(resolve(here, 'reorderable-rows.ts'))};
import { defineTable } from ${JSON.stringify(resolve(here, 'table-element.ts'))};
enableGrowingRows();
enableReorderableRows();
defineTable();
const query = new URLSearchParams(location.search);
document.documentElement.dir = query.get('dir') ?? 'ltr';
const table = document.querySelector('sb-table');
const rowsFrom = (from, count) => Array.from({ length: count }, (_, i) => ({ id: 'r' + (from + i) }));
table.columns = [
  { key: 'name', header: 'Name', cell: (row) => row.id + (query.has('grow') ? ' word'.repeat(Number(row.id.slice(1)) * 7 % 31) : '') },
];
table.rowHeight = query.has('grow') ? 'auto' : 30;
table.reorderColumn = true;
table.rowId = (row) => row.id;
table.rowLabel = (row) => row.id;
table.rows = rowsFrom(0, Number(query.get('rows') ?? 8));
const show = ({ id, previousId }) => {
  const rest = table.rows.filter((row) => row.id !== id);
  const at = previousId === null ? 0 : rest.findIndex((row) => row.id === previousId) + 1;
  table.rows = rest.toSpliced(at, 0, { id });
};
const fixture = {
  answer: 'now',
  moves: [],
  opened: 0,
  table,
  show: () => show(fixture.moves.at(-1)),
  hosts: () => [...table.querySelectorAll('[data-rowindex]')],
  row: (id) => fixture.hosts().find((row) => row.querySelector('button')?.getAttribute('aria-label') === 'Reorder ' + id),
  top: (id) => fixture.row(id)?.getBoundingClientRect().top,
  handle(id) {
    const box = fixture.row(id).querySelector('button').getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  },
  order: () => table.rows.slice(0, 8).map((row) => row.id.slice(1)).join(''),
  // The rows in view as they are drawn, and what is wrong with them: one over another, or a gap between two.
  drawn(without) {
    const grid = table.querySelector('[role="grid"]');
    const view = grid.getBoundingClientRect();
    const head = grid.querySelector('[role="columnheader"]').getBoundingClientRect().bottom;
    const rows = fixture.hosts()
      .map((row) => ({ id: row.querySelector('button').getAttribute('aria-label').slice(8), ...row.getBoundingClientRect().toJSON() }))
      .filter(({ id, bottom, top }) => id !== without && bottom > head + 1 && top < view.bottom - 1)
      .sort((a, b) => a.top - b.top);
    return rows.map(({ bottom, id, top }) => ({ bottom, id, top }));
  },
  left() {
    const grid = table.querySelector('[role="grid"]');
    const ranks = fixture.hosts().map((row) => Number(row.dataset.rowindex));
    return {
      animations: grid.getAnimations({ subtree: true }).length,
      classes: [...grid.querySelectorAll('[role="row"]'), grid].filter((row) => /z-raised|grabbing/.test(row.className)).length,
      doubled: ranks.length - new Set(ranks).size,
      ordered: ranks.every((rank, i) => i === 0 || rank === ranks[i - 1] + 1),
    };
  },
  prepend(count) { table.rows = [...rowsFrom(900000, count), ...table.rows]; },
  remove(id) { table.rows = table.rows.filter((row) => row.id !== id); },
};
table.addEventListener('item-move', (event) => {
  fixture.moves.push(event.detail);
  if (fixture.answer === 'now') show(event.detail);
  if (fixture.answer === 'refuse') event.preventDefault();
});
table.addEventListener('row-activate', () => (fixture.opened += 1));
await table.updateComplete;
window.fixture = fixture;
`;

interface Fixture {
  answer: 'later' | 'now' | 'refuse';
  drawn: (without?: string) => { bottom: number; id: string; top: number }[];
  handle: (id: string) => { x: number; y: number };
  left: () => object;
  moves: { from: number; id: string; nextId: unknown; previousId: unknown; to: number }[];
  opened: number;
  order: () => string;
  prepend: (count: number) => void;
  remove: (id: string) => void;
  row: (id: string) => HTMLElement | undefined;
  show: () => void;
  table: HTMLElement & { commitMove: unknown; selectIndex: (rank: number) => void };
  top: (id: string) => number;
}
declare const fixture: Fixture;

const markup = `<!doctype html><html lang="en"><head><title>Rows</title>
<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/page.css"></head><body>
<sb-table caption="Rows"></sb-table><script type="module" src="/bundle.js"></script></body></html>`;
// The header is at 20, the first row at 50, and eight rows of 30 px fill the grid.
const CSS = `body { margin: 0; padding: 20px; } sb-table { height: 270px; width: 300px; }
button { margin: 0; }`;

let server: PolicyPage;

beforeAll(async () => {
  const folder = mkdtempSync(join(tmpdir(), 'sb-reorderable-rows-'));
  const input = join(folder, 'entry.js');
  writeFileSync(input, entry);
  const result = await build({
    build: { minify: false, rollupOptions: { input }, target: 'esnext', write: false },
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: here,
  });
  rmSync(folder, { recursive: true });
  const chunk = (Array.isArray(result) ? result : [result])
    .flatMap((each) => ('output' in each ? each.output : []))
    .find((each) => each.type === 'chunk' && each.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  server = await servePolicyPage({ '/': markup, '/bundle.js': chunk.code, '/page.css': CSS });
}, scaled(60_000));
afterAll(() => server.close());

const NOTHING = { animations: 0, classes: 0, doubled: 0, ordered: true };

describe.each([
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
] as const)('dragging rows in %s', (name, type) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(() => browser?.close());

  /** Runs `play` on a page of its own, and looks at what is left in the end. */
  async function on(
    query: string,
    play: (page: Page) => Promise<void>,
    options: BrowserContextOptions = {}
  ): Promise<void> {
    const context = await browser.newContext({
      viewport: { height: 400, width: 500 },
      ...options,
    });
    const page = await context.newPage();
    const errors: Error[] = [];
    page.on('pageerror', (error) => errors.push(error));
    await page.goto(`${server.url}${query}`);
    await page.waitForFunction(() => 'fixture' in globalThis);
    await frames(page);
    await play(page);
    await expect.poll(() => page.evaluate(() => fixture.left())).toEqual(NOTHING);
    expect(errors).toEqual([]);
    await context.close();
  }

  const frames = (page: Page): Promise<void> =>
    page.evaluate(async () => {
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    });
  const top = (page: Page, id: string): Promise<number> =>
    page.evaluate((which) => fixture.top(which), id);
  const moves = (page: Page): Promise<Fixture['moves']> => page.evaluate(() => fixture.moves);

  /** Press the handle of `id` and move `by` px, with the button still down. */
  async function lift(page: Page, id: string, by: number): Promise<{ x: number; y: number }> {
    const { x, y } = await page.evaluate((which) => fixture.handle(which), id);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + Math.sign(by) * 4);
    await page.mouse.move(x, y + by, { steps: 4 });
    await frames(page);
    return { x, y: y + by };
  }

  /** The rows but `id` are drawn edge to edge, with one place free. */
  const expectRoom = (page: Page, id: string): Promise<void> =>
    expect
      .poll(() =>
        page.evaluate((which) => {
          const rows = fixture.drawn(which);
          return rows.slice(1).flatMap(({ top: at }, i) => {
            const gap = Math.round(at - rows[i]!.bottom);
            return gap === 0 ? [] : [gap];
          });
        }, id)
      )
      .toEqual([30]);

  it('moves the row with the pointer and the others out of its way, and opens nothing', () =>
    on('', async (page) => {
      await lift(page, 'r1', 62);
      await expect.poll(() => top(page, 'r1')).toBeCloseTo(138, 0);
      await expect.poll(() => top(page, 'r2')).toBeCloseTo(80, 0);
      await expect.poll(() => top(page, 'r3')).toBeCloseTo(110, 0);
      await page.mouse.up();
      expect(await moves(page)).toEqual([
        { from: 1, id: 'r1', nextId: 'r4', previousId: 'r3', to: 3 },
      ]);
      await expect.poll(() => top(page, 'r1')).toBe(140);
      expect(await page.evaluate(() => [fixture.order(), fixture.opened])).toEqual(['02314567', 0]);
      expect(await page.getByRole('menu').count()).toBe(0);
    }));

  it(
    'scrolls through a long list with the row in hand, far past where its host was',
    () =>
      on('?rows=5000', async (page) => {
        const { x } = await lift(page, 'r2', 60);
        await page.mouse.move(x, 285);
        await expect
          .poll(() => page.evaluate(() => Number(fixture.drawn('r2')[0]!.id.slice(1))), {
            timeout: scaled(10_000),
          })
          .toBeGreaterThan(60);
        // In the middle the scroll stops, and the row is still under the pointer.
        await page.mouse.move(x, 170);
        await frames(page);
        expect(await top(page, 'r2')).toBeCloseTo(151, 0);
        await expectRoom(page, 'r2');
        await page.mouse.up();
        const [move] = await moves(page);
        expect(move).toMatchObject({ from: 2, id: 'r2' });
        expect(move!.previousId).toBe(`r${move!.to}`);
        expect(move!.nextId).toBe(`r${move!.to + 1}`);
        await expectNoGap(page);
        // And back up to the start.
        await lift(page, 'r2', -20);
        await page.mouse.move(x, 55);
        await expect
          .poll(() => page.evaluate(() => fixture.drawn('r2')[0]!.id), { timeout: scaled(10_000) })
          .toBe('r0');
        await frames(page);
        await page.mouse.up();
        expect((await moves(page))[1]).toMatchObject({ id: 'r2', previousId: null, to: 0 });
      }),
    scaled(30_000)
  );

  const expectNoGap = (page: Page): Promise<void> =>
    expect
      .poll(() =>
        page.evaluate(() =>
          fixture
            .drawn()
            .slice(1)
            .every(({ top: at }, i) => Math.abs(at - fixture.drawn()[i]!.bottom) < 1)
        )
      )
      .toBe(true);

  it('works where the list is higher than the browser can scroll', () =>
    on('?rows=300000', async (page) => {
      await page.evaluate(() => fixture.table.selectIndex(150_000));
      await frames(page);
      await lift(page, 'r149998', -62);
      await expectRoom(page, 'r149998');
      await page.mouse.up();
      expect(await moves(page)).toEqual([
        { from: 149_998, id: 'r149998', nextId: 'r149996', previousId: 'r149995', to: 149_996 },
      ]);
      await expectNoGap(page);
    }));

  it('stays under the pointer when rows come and go above it, and ends when it goes itself', () =>
    on('', async (page) => {
      await lift(page, 'r1', 62);
      const before = await top(page, 'r1');
      await page.evaluate(() => fixture.prepend(1));
      await frames(page);
      expect(await top(page, 'r1')).toBeCloseTo(before, 0);
      await expectRoom(page, 'r1');
      await page.evaluate(() => fixture.remove('r900000'));
      await frames(page);
      expect(await top(page, 'r1')).toBeCloseTo(before, 0);
      await page.evaluate(() => fixture.remove('r1'));
      await frames(page);
      await page.mouse.up();
      expect(await moves(page)).toEqual([]);
      await expectNoGap(page);
      await lift(page, 'r0', 32);
      await page.mouse.up();
      expect(await moves(page)).toHaveLength(1);
    }));

  it('keeps the dropped order on the screen until the rows come, also while the list scrolls', () =>
    on('?rows=200', async (page) => {
      await page.evaluate(() => (fixture.answer = 'later'));
      await lift(page, 'r1', 62);
      await page.mouse.up();
      await expect.poll(() => top(page, 'r1')).toBe(140);
      await expect.poll(() => top(page, 'r2')).toBe(80);
      for (const by of [1500, -1500]) {
        await page.mouse.wheel(0, by);
        await expect
          .poll(() => page.evaluate(() => fixture.drawn()[0]!.id))
          .toBe(by > 0 ? 'r50' : 'r0');
        await expectNoGap(page);
      }
      // A wheel scrolls smoothly in some engines, and its last pixel takes a while.
      await expect.poll(() => top(page, 'r1')).toBe(140);
      await page.evaluate(() => fixture.show());
      await frames(page);
      expect(await top(page, 'r1')).toBe(140);
      expect(await page.evaluate(() => fixture.order())).toBe('02314567');
    }));

  it('puts the row back on Escape, on a refusal, and when storing the move fails', () =>
    on('', async (page) => {
      await lift(page, 'r1', 62);
      await page.keyboard.press('Escape');
      await expect.poll(() => top(page, 'r1')).toBe(80);
      await page.mouse.up();
      expect(await moves(page)).toEqual([]);
      await page.evaluate(() => (fixture.answer = 'refuse'));
      await lift(page, 'r1', 62);
      await page.mouse.up();
      await expect.poll(() => top(page, 'r1')).toBe(80);
      await page.evaluate(() => {
        fixture.answer = 'later';
        fixture.table.commitMove = () =>
          new Promise((_, reject) => setTimeout(() => reject(new Error('offline')), 50));
      });
      await lift(page, 'r1', 62);
      await page.mouse.up();
      await expect.poll(() => top(page, 'r1')).toBe(80);
      await expectNoGap(page);
    }));

  it('slides nothing with reduced motion, and the row follows the pointer', () =>
    on(
      '',
      async (page) => {
        await lift(page, 'r1', 62);
        expect(await top(page, 'r1')).toBeCloseTo(138, 0);
        expect(await top(page, 'r2')).toBe(80);
        expect(
          await page.evaluate(
            () => document.getAnimations().filter(({ playState }) => playState === 'running').length
          )
        ).toBe(0);
        await page.mouse.up();
        expect(await top(page, 'r1')).toBe(140);
      },
      { reducedMotion: 'reduce' }
    ));

  it('works from right to left, where the handles are at the right', () =>
    on('?dir=rtl', async (page) => {
      const { x } = await page.evaluate(() => fixture.handle('r0'));
      expect(x).toBeGreaterThan(420);
      await lift(page, 'r3', -62);
      await page.mouse.up();
      expect(await page.evaluate(() => fixture.order())).toBe('03124567');
    }));

  it('makes room of the height of the row, where rows are as high as their text', () =>
    on('?rows=300&grow', async (page) => {
      const height = await page.evaluate(() => fixture.row('r1')!.offsetHeight);
      await lift(page, 'r1', 90);
      const gaps = (): Promise<number[]> =>
        page.evaluate(() => {
          const rows = fixture.drawn('r1');
          return rows
            .slice(1)
            .map(({ top: at }, i) => Math.round(at - rows[i]!.bottom))
            .filter((gap) => gap !== 0);
        });
      // The list takes each height up to the next whole pixel.
      await expect
        .poll(async () => (await gaps()).map((gap) => Math.abs(gap - height) <= 1))
        .toEqual([true]);
      await page.mouse.up();
      expect(await moves(page)).toHaveLength(1);
      await expectNoGap(page);
    }));

  it.runIf(name === 'chromium')('drags with a finger by the handle, at the end of the row', () =>
    on(
      '?rows=100',
      async (page) => {
        const cdp = await page.context().newCDPSession(page);
        const touch = (
          kind: 'touchEnd' | 'touchMove' | 'touchStart',
          ...touchPoints: { id: number; x: number; y: number }[]
        ) => cdp.send('Input.dispatchTouchEvent', { touchPoints, type: kind });
        const { x, y } = await page.evaluate(() => fixture.handle('r1'));
        expect(x).toBeGreaterThan(280);
        await touch('touchStart', { id: 1, x, y });
        for (let by = 10; by <= 70; by += 10) await touch('touchMove', { id: 1, x, y: y + by });
        await touch('touchEnd');
        expect(await page.evaluate(() => fixture.order())).toMatch(/^0231/);
        // Anywhere else a finger scrolls.
        await touch('touchStart', { id: 1, x: 60, y: 250 });
        for (let by = 10; by <= 150; by += 10)
          await touch('touchMove', { id: 1, x: 60, y: 250 - by });
        await touch('touchEnd');
        await expect.poll(() => page.evaluate(() => fixture.drawn()[0]!.id)).not.toBe('r0');
        expect(await moves(page)).toHaveLength(1);
        // A tap that meets a list still in motion only stops it.
        const place = (): Promise<{ id: string; top: number }> =>
          page.evaluate(() => fixture.drawn()[2]!);
        let before: unknown;
        await expect
          .poll(async () => {
            const last = before;
            before = JSON.stringify(await place());
            await page.waitForTimeout(150);
            return last === before;
          })
          .toBe(true);
        const shown = await page.evaluate((id) => fixture.handle(id), (await place()).id);
        await page.touchscreen.tap(shown.x, shown.y);
        await expect.poll(() => page.getByRole('menu').count()).toBe(1);
        await page.keyboard.press('Escape');
      },
      { hasTouch: true, isMobile: true }
    )
  );
});
