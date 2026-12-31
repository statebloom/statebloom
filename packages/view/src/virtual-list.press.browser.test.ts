// @vitest-environment node
//
// A real mouse press on a row of a windowed table, and rows that arrive before it, during it and after it,
// in three engines (#1018). The mouse and the page take turns, so each order is made on purpose and none
// depends on how fast the machine is. A list too high to lay out also corrects its scroll position late
// (virtual-list-scroll.ts), which the page does here when the test says so.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

const ROW = 20;
/** Few enough that the browser lays out the whole height, so the list corrects nothing. */
const COUNT = 100_000;
const LONG_COUNT = 1_000_000;
/** The first row in view. */
const TOP = COUNT / 2;
const PRESSED = TOP + 4;

const entry = `
import { defineTable } from ${JSON.stringify(resolve(here, 'table-element.ts'))};
// The list's only clock is that of the late correction.
let timers = new Map();
let timerId = 0;
window.setTimeout = (run) => {
  timers.set(++timerId, run);
  return timerId;
};
window.clearTimeout = (id) => timers.delete(id);
defineTable();
const table = document.querySelector('sb-table');
const load = (start, end, rowAt = (rank) => ({ id: 't' + rank, title: 'Task ' + rank })) => {
  table.start = start;
  table.rows = Array.from({ length: end - start }, (_, i) => rowAt(start + i));
};
table.columns = [{ key: 'title', header: 'Task', cell: (row) => row.title }];
table.rowId = (row) => row.id;
const count = Number(new URLSearchParams(location.search).get('count'));
table.count = count;
load(0, 60);
let asked = null;
let holds = false;
table.addEventListener('window-change', ({ detail }) => {
  asked = detail;
  if (!holds) load(detail.start, detail.end);
});
await table.updateComplete;
const grid = table.querySelector('[role="grid"]');
const nextFrame = () => new Promise(requestAnimationFrame);
const arrivals = {
  asked: () => load(asked.start, asked.end),
  changed: () => load(asked.start, asked.end, (rank) => ({ id: 't' + rank, title: 'Renamed ' + rank })),
  elsewhere: () => load(100, 160),
  inserted: () => {
    table.count += 1;
    load(asked.start, asked.end, (rank) => ({ id: 't' + (rank - 1), title: 'Task ' + (rank - 1) }));
  },
  longer: () => {
    table.count += 1;
    load(asked.start, asked.end);
  },
  unloaded: () => load(asked.start, asked.end, () => null),
};
window.fixture = {
  // Rendered in a microtask, which is before the next listener of an event.
  arrive(name) {
    arrivals[name]();
    return table.updateComplete;
  },
  arriveOn(type, name) {
    addEventListener(type, () => this.arrive(name), { capture: true, once: true });
  },
  // Every row selected, and rows in view that the table has while it waits for the window it asked for.
  async prepare() {
    grid.scrollTop = ${(TOP - 3) * ROW};
    while (asked === null) await nextFrame();
    await table.updateComplete;
    await nextFrame();
    holds = true;
    asked = null;
    grid.scrollTop = ${TOP * ROW};
    while (asked === null) await nextFrame();
    table.selection = { except: [] };
    await table.updateComplete;
    await nextFrame();
    const row = grid.querySelector('[data-rowindex="${PRESSED}"]').getBoundingClientRect();
    return { x: row.x + 20, y: row.y + row.height / 2 };
  },
  deselected: () => table.selection.except,
  correct() {
    while (timers.size > 0) {
      const due = timers;
      timers = new Map();
      for (const run of due.values()) run();
    }
    return grid.scrollTop;
  },
  // Every row selected, in the middle of the rows after steps that leave a correction to do.
  async prepareDrift() {
    table.selectIndex(count / 2);
    await nextFrame();
    this.correct();
    for (let i = 0; i < 3; i++) {
      grid.scrollTop -= 80;
      await nextFrame();
      await nextFrame();
    }
    table.selection = { except: [] };
    await table.updateComplete;
    await nextFrame();
    window.addEventListener('pointerdown', ({ target }) => {
      this.pressed = 't' + target.closest('[data-rowindex]').dataset.rowindex;
    }, true);
    const row = [...grid.querySelectorAll('[data-rowindex]')]
      .map((host) => host.getBoundingClientRect())
      .find(({ top }) => top >= 200);
    return { edge: row.top, middle: row.top + row.height / 2, scrollTop: grid.scrollTop, x: row.x + 20 };
  },
};
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>pressed table fixture</title>
<link rel="stylesheet" href="/fixture.css">
<sb-table caption="Tasks" multiselectable row-height="${ROW}"></sb-table>
<script type="module" src="/bundle.js"></script>`;

const css = 'body { margin: 0 } sb-table { height: 400px; width: 400px }';

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-virtual-list-press-'));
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

type Arrival = 'asked' | 'changed' | 'elsewhere' | 'inserted' | 'longer' | 'unloaded';

interface Fixture {
  arrive(name: Arrival): Promise<unknown>;
  arriveOn(type: string, name: Arrival): void;
  /** Does the late correction now. Returns the scroll position after it. */
  correct(): number;
  deselected(): string[];
  prepare(): Promise<{ readonly x: number; readonly y: number }>;
  prepareDrift(): Promise<Record<'edge' | 'middle' | 'scrollTop' | 'x', number>>;
  /** The id of the row the browser found under the last press. */
  readonly pressed: string;
}
declare global {
  var fixture: Fixture;
}

let server: PolicyPage;

beforeAll(async () => {
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': await bundle(),
    '/fixture.css': css,
  });
}, scaled(60_000));

afterAll(() => server?.close());

async function open(browser: Browser, count: number): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(`${server.url}?count=${count}`);
  await page.waitForFunction(() => globalThis.ready === true);
  return page;
}

const arrive = (page: Page, name: Arrival): Promise<unknown> =>
  page.evaluate((arrival) => globalThis.fixture.arrive(arrival), name);
/** The rows arrive in the task of the next event of `type`, before the table hears of it. */
const arriveOn = (page: Page, type: string, name: Arrival): Promise<void> =>
  page.evaluate(([on, arrival]) => globalThis.fixture.arriveOn(on, arrival), [type, name] as const);

/** A Ctrl or Cmd click, with the arrival at each place it can have. */
const orders: Record<string, (page: Page, name: Arrival) => Promise<void>> = {
  'before the press': async (page, name) => {
    await arrive(page, name);
    await page.mouse.down();
    await page.mouse.up();
  },
  'in the task of the press': async (page, name) => {
    await arriveOn(page, 'mousedown', name);
    await page.mouse.down();
    await page.mouse.up();
  },
  'between the press and the release': async (page, name) => {
    await page.mouse.down();
    await arrive(page, name);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await page.mouse.up();
  },
  'in the task of the release': async (page, name) => {
    await arriveOn(page, 'pointerup', name);
    await page.mouse.down();
    await page.mouse.up();
  },
  'after the release': async (page, name) => {
    await page.mouse.down();
    await page.mouse.up();
    await arrive(page, name);
  },
};

const ROW_PRESSED = [`t${PRESSED}`];
const cases: ReadonlyArray<
  readonly [title: string, name: Arrival, before: readonly string[], during: readonly string[]]
> = [
  ['the window the scroll asked for', 'asked', ROW_PRESSED, ROW_PRESSED],
  ['other data of the same rows', 'changed', ROW_PRESSED, ROW_PRESSED],
  ['a longer result', 'longer', ROW_PRESSED, ROW_PRESSED],
  // Another row is under the mouse at the release than at the press.
  ['a row above it', 'inserted', [`t${PRESSED - 1}`], []],
  // No row is under the mouse at the release.
  ['a window of other rows', 'elsewhere', [], []],
  ['a window without its data', 'unloaded', [], []],
];

describe.each([
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
] as const)('a click on a row in %s', (_, type) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(() => browser?.close());

  it.each(cases)(
    'acts on the row that was pressed or on none, with %s',
    async (_title, name, before, during) => {
      const seen: Record<string, readonly string[]> = {};
      for (const [order, click] of Object.entries(orders)) {
        const page = await open(browser, COUNT);
        const { x, y } = await page.evaluate(() => globalThis.fixture.prepare());
        await page.mouse.move(x, y);
        await page.keyboard.down('ControlOrMeta');
        await click(page, name);
        seen[order] = await page.evaluate(() => globalThis.fixture.deselected());
        await page.close();
      }
      expect(seen).toEqual({
        'before the press': before,
        'in the task of the press': during,
        'between the press and the release': during,
        'in the task of the release': during,
        'after the release': ROW_PRESSED,
      });
    },
    scaled(60_000)
  );

  // In Firefox the correction moves the rows by a fraction of a pixel, so that at the edge of a row the
  // release can be over another one than the press. It is with this row height and these steps.
  it.each(['middle', 'edge'] as const)(
    'acts on the row that was pressed at its %s, with the late correction before the release',
    async (place) => {
      const page = await open(browser, LONG_COUNT);
      const at = await page.evaluate(() => globalThis.fixture.prepareDrift());
      await page.mouse.move(at.x, at[place]);
      await page.keyboard.down('ControlOrMeta');
      await page.mouse.down();
      const corrected = await page.evaluate(() => globalThis.fixture.correct());
      expect(Math.abs(corrected - at.scrollTop)).toBeGreaterThan(100);
      await page.mouse.up();
      const { deselected, pressed } = await page.evaluate(() => ({
        deselected: globalThis.fixture.deselected(),
        pressed: globalThis.fixture.pressed,
      }));
      expect(deselected).toEqual([pressed]);
      await page.close();
    },
    scaled(60_000)
  );
});
