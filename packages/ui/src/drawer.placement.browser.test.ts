// @vitest-environment node
//
// Each `drawer()` placement rests on its own viewport edge, in both writing directions, observed in
// real browser engines with the checked-in ui stylesheet. The UA stylesheet gives a modal `<dialog>`
// `margin: auto`, `inset: 0` and a `max-width` short of the viewport, so a drawer that sets only its
// own edge lands centred or on the opposite edge; jsdom has no UA layout, so only a real engine
// shows it. Reduced motion, so the drawer rests where it opens and no slide has to be waited out.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const drawerPath = resolve(here, 'drawer.ts');
const stylesheet = readFileSync(resolve(here, '../styles.css'), 'utf8');

const entry = `
import { drawer } from ${JSON.stringify(drawerPath)};
window.openDrawer = (placement, direction) => {
  document.documentElement.dir = direction;
  const body = document.createElement('p');
  body.textContent = 'Filters';
  window.handle = drawer({ placement, heading: 'Panel', body, onClose: () => window.handle.destroy() });
  const box = document.querySelector('dialog').getBoundingClientRect();
  return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
};
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>drawer placement fixture</title>
<link rel="stylesheet" href="/styles.css">
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-drawer-placement-')), 'entry.ts');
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
  ['webkit', webkit],
];

const WIDTH = 800;
const HEIGHT = 600;
// `size` defaults to `md`: `max-w-md` (28rem) across, and a 28rem ceiling for the block-end sheet.
const MD = 448;

type Placement = 'block-end' | 'inline-end' | 'inline-start';
type Direction = 'ltr' | 'rtl';

interface Box {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

interface PlacementPage {
  handle?: { destroy: () => void };
  openDrawer: (placement: Placement, direction: Direction) => Box;
}

const cases: readonly (readonly [Placement, Direction, 'left' | 'right' | null])[] = [
  ['inline-start', 'ltr', 'left'],
  ['inline-start', 'rtl', 'right'],
  ['inline-end', 'ltr', 'right'],
  ['inline-end', 'rtl', 'left'],
  ['block-end', 'ltr', null],
  ['block-end', 'rtl', null],
];

let server: Server;
let code: string;

beforeAll(async () => {
  code = await bundle();
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(code);
    } else if (req.url === '/styles.css') {
      res.setHeader('content-type', 'text/css');
      res.end(stylesheet);
    } else {
      res.setHeader('content-type', 'text/html');
      res.end(fixture);
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
}, 60_000);

afterAll(() => {
  server?.close();
});

describe.each(engines)('drawer() placement in %s', (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext({
      viewport: { width: WIDTH, height: HEIGHT },
      reducedMotion: 'reduce',
    });
    page = await context.newPage();
    const { port } = server.address() as AddressInfo;
    await page.goto(`http://127.0.0.1:${String(port)}/`);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  }, scaled(60_000));

  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  afterEach(async () => {
    await page.evaluate(() => {
      (globalThis as unknown as PlacementPage).handle?.destroy();
      document.querySelectorAll('sb-overlay').forEach((element) => element.remove());
    });
  });

  const open = (placement: Placement, direction: Direction): Promise<Box> =>
    page.evaluate(
      ([where, dir]) => (globalThis as unknown as PlacementPage).openDrawer(where, dir),
      [placement, direction] as const
    );

  it.each(cases)('%s in %s rests on its edge', async (placement, direction, edge) => {
    const box = await open(placement, direction);
    if (edge === null) {
      // The bottom sheet: flush with the bottom and both sides, capped below the viewport height.
      expect(box.bottom).toBeCloseTo(HEIGHT, 0);
      expect(box.left).toBeCloseTo(0, 0);
      expect(box.right).toBeCloseTo(WIDTH, 0);
      expect(box.bottom - box.top).toBeLessThanOrEqual(MD + 0.5);
      return;
    }
    // A side drawer: full height, `max-w-md` wide, flush with its own edge.
    expect(box.top).toBeCloseTo(0, 0);
    expect(box.bottom).toBeCloseTo(HEIGHT, 0);
    expect(box.right - box.left).toBeCloseTo(MD, 0);
    if (edge === 'left') expect(box.left).toBeCloseTo(0, 0);
    else expect(box.right).toBeCloseTo(WIDTH, 0);
  });
});
