// @vitest-environment node
//
// What a user sees of pinned columns, in three engines, left to right and right to left, with and without
// forced colors: they stay at the start edge at every sideways position, and nothing that passes under them
// shows. The page has its own Playwright context, which Browser Mode has no forced colors for. The source is
// bundled by Vite and served from a loopback origin.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type BrowserType, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

const entry = `
import { defineTable } from ${JSON.stringify(resolve(here, 'table-element.ts'))};
defineTable();
document.documentElement.dir = new URLSearchParams(location.search).get('dir');
const table = document.querySelector('sb-table');
table.columns = Array.from({ length: 20 }, (_, i) => ({
  cell: (row) => (i < 2 ? row.id : 'XXXXXXXXXXXXXXXXXXXX'),
  header: i < 2 ? 'Pinned' : 'XXXXXXXXXXXXXXXXXXXX',
  key: 'k' + i,
  pinned: i < 2,
}));
table.gridTemplateColumns = 'repeat(20, 100.4px)';
table.rowId = (row) => row.id;
table.rows = Array.from({ length: 20 }, (_, i) => ({ id: 't' + i }));
await table.updateComplete;
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>pinned columns fixture</title>
<link rel="stylesheet" href="/fixture.css">
<sb-table caption="Tasks" row-height="40"></sb-table>
<script type="module" src="/bundle.js"></script>`;

// Room between the cells and around them, through which a cell below could show.
const css = `
body { margin: 0 }
sb-table { width: 600px; height: 240px }
[role='row'] { column-gap: 7px; padding-inline: 5px }
[data-selected] { --sb-surface: rgb(200 220 255); background: var(--sb-surface) }
`;

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-pinned-columns-'));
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

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

let server: PolicyPage;

beforeAll(async () => {
  const files = { '/': fixture, '/bundle.js': await bundle(), '/fixture.css': css };
  // Playwright adds a style element of its own for a screenshot of WebKit.
  const deliberate = (violation: string) => violation.startsWith('style-src-elem inline');
  server = await servePolicyPage(files, { deliberate });
}, scaled(60_000));

afterAll(() => server?.close());

/** Scrolls sideways by `distance` from the start. Returns the pinned cells of the header and two rows, from the
 * start edge of the grid, and what lies on top at each of a net of points in the part they cover. */
const look = (page: Page, distance: number) =>
  page.evaluate(async (to) => {
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const rtl = document.documentElement.dir === 'rtl';
    grid.scrollLeft = rtl ? -to : to;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const view = grid.getBoundingClientRect();
    const rows = ['[aria-rowindex="1"]', '[data-rowindex="0"]', '[data-rowindex="3"]'];
    const fromStart = ({ left, right }: DOMRect): number[] =>
      rtl
        ? [view.left + grid.clientWidth - right, view.left + grid.clientWidth - left]
        : [left - view.left, right - view.left];
    const on = new Set<string>();
    const edges = rows.map((selector) => {
      const row = grid.querySelector(selector)!;
      const cells = [...row.querySelectorAll(':scope > .k0, :scope > .k1')];
      const box = row.getBoundingClientRect();
      const end = Math.max(...cells.map((cell) => fromStart(cell.getBoundingClientRect())[1]!));
      for (let x = 1; x < end - 1; x += 2) {
        for (const y of [box.top + 1, box.top + box.height / 2, box.bottom - 1]) {
          const at = rtl ? view.left + grid.clientWidth - x : view.left + x;
          on.add(document.elementFromPoint(at, y)!.closest('.cell')?.className ?? 'no cell');
        }
      }
      return cells.map((cell) => fromStart(cell.getBoundingClientRect()));
    });
    return { edges, on: [...on].toSorted(), scrolled: Math.abs(grid.scrollLeft) };
  }, distance);

describe.each(engines)('pinned columns in %s', (_name, type) => {
  it.each([
    ['ltr', 'none'],
    ['rtl', 'none'],
    ['ltr', 'active'],
    ['rtl', 'active'],
  ] as const)(
    'cover what passes under them, %s, with forced colors %s',
    async (dir, forcedColors) => {
      const browser = await type.launch();
      try {
        const context = await browser.newContext({
          forcedColors,
          viewport: { height: 300, width: 600 },
        });
        const page = await context.newPage();
        await page.goto(`${server.url}?dir=${dir}`);
        await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);

        const start = await look(page, 0);
        expect(start.edges.map((cells) => cells.length)).toEqual([2, 2, 2]);
        const shots: Buffer[] = [];
        for (const distance of [40, 87, 900, 5000]) {
          const { edges, on, scrolled } = await look(page, distance);
          expect(scrolled).toBeGreaterThan(distance === 5000 ? 1400 : distance - 1);
          expect(on).toEqual(['cell k0', 'cell k1']);
          for (const [first, second] of edges) {
            expect(first![0]).toBeCloseTo(0, 0);
            expect(second![0]).toBeLessThanOrEqual(first![1]!); // nothing between them
            expect(second![1]).toBeGreaterThan(198);
            expect(second![1]).toBeLessThan(202);
          }
          shots.push(
            await page.screenshot({
              clip: { height: 200, width: 198, x: dir === 'rtl' ? 600 - 198 : 0, y: 0 },
            })
          );
        }
        // Other text has passed under each, and not one pixel is another.
        for (const shot of shots.slice(1)) expect(shot.equals(shots[0]!)).toBe(true);
      } finally {
        await browser.close();
      }
    },
    scaled(60_000)
  );
});
