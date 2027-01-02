// @vitest-environment node
//
// Dragging in `<sb-reorder-list>` with real input: a mouse in three engines, fingers through the DevTools
// protocol in Chromium. Playwright has no finger that moves in WebKit, so there the pointer events of a touch
// are dispatched. Each page belongs to its test, and a test ends with a look at what the drag left behind.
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

/** The page: it answers each move as `fixture.answer` says, and counts what listens on the window. */
const entry = `
const listening = new Map();
const add = window.addEventListener;
window.addEventListener = function (type, listener, options) {
  if (options?.signal) {
    listening.set(options.signal, type);
    options.signal.addEventListener('abort', () => listening.delete(options.signal));
  }
  return add.call(this, type, listener, options);
};
import { defineReorderList } from ${JSON.stringify(resolve(here, 'reorder-list.ts'))};
const element = document.querySelector('sb-reorder-list');
const list = element.firstElementChild;
const itemOf = (id) => list.querySelector('[data-reorder-list-item="' + id + '"]');
const show = ({ id, nextId }) => list.insertBefore(itemOf(id), nextId === null ? null : itemOf(nextId));
const fixture = {
  answer: 'now',
  cancelled: 0,
  escapes: 0,
  clicks: 0,
  moves: [],
  pointerId: 1,
  show: () => show(fixture.moves.at(-1)),
  top: (id) => itemOf(id).getBoundingClientRect().top,
  handle(id) {
    const box = itemOf(id).querySelector('button').getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  },
  order: () => [...list.children].map((item) => item.dataset.reorderListItem ?? '-').join(''),
  isMenuOpen: () => element.querySelector('[role="menu"][data-state="open"]') !== null,
  running: () => document.getAnimations().filter((animation) =>
    animation.playState === 'running' && animation.effect.target.matches('li')).length,
  left: () => ({
    animations: list.getAnimations({ subtree: true }).length,
    attributes: [...list.children].flatMap((item) => item.getAttributeNames())
      .filter((name) => name !== 'data-reorder-list-item'),
    captured: element.hasPointerCapture(fixture.pointerId),
    classes: element.className.includes('grabbing'),
    listening: [...listening.values()],
  }),
  // Saves fail after a moment; the page then shows the old order.
  failSaves() {
    element.commit = ({ id, from }) => new Promise((_, reject) => setTimeout(() => {
      const others = [...list.children].filter((item) => item !== itemOf(id));
      list.insertBefore(itemOf(id), others[from] ?? null);
      reject(new Error('offline'));
    }, 600));
  },
  // What plays on an item: the tint has an outline, a slide a translate.
  playing: (id, kind) => itemOf(id).getAnimations()
    .filter((animation) => kind in animation.effect.getKeyframes()[0])
    .map((animation) => animation.effect.getTiming().duration),
  outline: (id) => getComputedStyle(itemOf(id)).outlineStyle,
  insert(beforeId, height) {
    const item = document.createElement('li');
    item.dataset.reorderListItem = 'x';
    item.style.height = height + 'px';
    itemOf(beforeId).before(item);
  },
  remove: (id) => itemOf(id).remove(),
  // As a framework without keys does it.
  rewrite: (ids) => [...ids].forEach((id, index) => {
    list.children[index].dataset.reorderListItem = id;
  }),
  touch(type, id, y, pointerId = fixture.pointerId) {
    const target = itemOf(id)?.querySelector('button') ?? document.body;
    target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
      cancelable: true, clientX: 100, clientY: y, composed: true, isPrimary: pointerId === fixture.pointerId, pointerId,
      pointerType: 'touch',
    }));
  },
};
element.addEventListener('item-move', (event) => {
  fixture.moves.push(event.detail);
  if (fixture.answer === 'now') show(event.detail);
  if (fixture.answer === 'refuse') event.preventDefault();
});
// Firefox gives the mouse another id than the others.
add.call(window, 'pointermove', ({ pointerId }) => (fixture.pointerId = pointerId), { capture: true, once: true });
add.call(window, 'click', () => (fixture.clicks += 1));
add.call(window, 'keydown', ({ key }) => key === 'Escape' && (fixture.escapes += 1));
add.call(window, 'pointercancel', () => (fixture.cancelled += 1), true);
defineReorderList();
window.fixture = Object.assign(fixture, { element });
`;

interface Fixture {
  answer: 'later' | 'now' | 'refuse';
  cancelled: number;
  clicks: number;
  element: HTMLElement & { commit: unknown };
  escapes: number;
  failSaves: () => void;
  handle: (id: string) => { x: number; y: number };
  insert: (beforeId: string, height: number) => void;
  isMenuOpen: () => boolean;
  left: () => object;
  moves: object[];
  order: () => string;
  outline: (id: string) => string;
  playing: (id: string, kind: 'outlineStyle' | 'translate') => number[];
  pointerId: number;
  remove: (id: string) => void;
  rewrite: (ids: string) => void;
  running: () => number;
  show: () => void;
  top: (id: string) => number;
  touch: (type: string, id: string, y: number, pointerId?: number) => void;
}
declare const fixture: Fixture;

// Forty px a row, and 100 for `b` in `.tall`.
const CSS = `
body { margin: 0; padding: 20px; }
ul { list-style: none; margin: 0; padding: 0; width: 300px; }
li { box-sizing: border-box; height: 40px; position: relative; }
button { block-size: 32px; inline-size: 32px; inset-block-start: 4px; inset-inline-end: 0; position: absolute; }
[role="menu"] button { position: static; }
.tall li[data-reorder-list-item="b"] { height: 100px; }
.box { height: 200px; overflow-y: auto; }
`;

const markup = (ids: string, attributes = '', around = ''): string => `<!doctype html>
<html lang="en" ${attributes}><head><title>Drag</title><meta name="viewport" content="width=device-width"></head><body>
<div class="${around}"><sb-reorder-list><ul aria-label="Food">${[...ids]
  .map((id) =>
    id === '-' ? '<li>Fixed</li>' : `<li data-reorder-list-item="${id}">Item ${id}</li>`
  )
  .join('')}</ul></sb-reorder-list></div>
<script type="module" src="/bundle.js"></script></body></html>`;

let server: PolicyPage;
const pages: Record<string, string> = {};

beforeAll(async () => {
  const folder = mkdtempSync(join(tmpdir(), 'sb-reorder-drag-'));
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
  server = await servePolicyPage({ '/bundle.js': chunk.code, '/page.css': CSS });
  const add = (html: string): string =>
    server.add(html.replace('</head>', '<link rel="stylesheet" href="/page.css"></head>'));
  pages.plain = add(markup('abcd'));
  pages.tall = add(markup('ab-cd', '', 'tall'));
  pages.rtl = add(markup('abcd', 'dir="rtl"'));
  pages.long = add(markup('abcdefghijklmnopqrstuvwyz'));
  pages.box = add(markup('abcdefghijklmnop', '', 'box'));
}, scaled(60_000));
afterAll(() => server.close());

const NOTHING = { animations: 0, attributes: [], captured: false, classes: false, listening: [] };

describe.each([
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
] as const)('dragging in %s', (name, type) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(() => browser?.close());

  /** Runs `play` on a page of its own, and looks at what is left in the end. */
  async function on(
    which: string,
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
    await page.goto(pages[which]!);
    await page.waitForFunction(() => 'fixture' in globalThis);
    await play(page);
    await expect.poll(() => page.evaluate(() => fixture.left())).toEqual(NOTHING);
    expect(errors).toEqual([]);
    await context.close();
  }

  const handle = (page: Page, id: string): Promise<{ x: number; y: number }> =>
    page.evaluate((which) => fixture.handle(which), id);
  const top = (page: Page, id: string): Promise<number> =>
    page.evaluate((which) => fixture.top(which), id);
  const order = (page: Page): Promise<string> => page.evaluate(() => fixture.order());
  const frames = (page: Page): Promise<void> =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(() => done()))
          )
        )
    );

  /** Press the handle of `id` and move `by` px, with the button still down. The item follows from where the
   * press became a drag, 4 px on. */
  async function lift(page: Page, id: string, by: number): Promise<{ x: number; y: number }> {
    const { x, y } = await handle(page, id);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + Math.sign(by) * 4);
    await page.mouse.move(x, y + by, { steps: 4 });
    await frames(page);
    return { x, y: y + by };
  }

  it('moves the item with the pointer, and reports the drop once', () =>
    on('plain', async (page) => {
      const before = await top(page, 'a');
      await lift(page, 'a', 84);
      await expect.poll(() => top(page, 'a')).toBeCloseTo(before + 80, 0);
      await expect.poll(() => top(page, 'b')).toBeCloseTo(before, 0);
      await expect.poll(() => top(page, 'c')).toBeCloseTo(before + 40, 0);
      expect(await top(page, 'd')).toBe(before + 120);
      expect(await order(page)).toBe('abcd');
      expect(await page.evaluate(() => fixture.moves)).toEqual([]);
      await page.mouse.up();
      expect(await page.evaluate(() => fixture.moves)).toEqual([
        { from: 0, id: 'a', nextId: 'd', previousId: 'c', to: 2 },
      ]);
      expect(await order(page)).toBe('bcad');
      await expect.poll(() => top(page, 'a')).toBe(before + 80);
      expect(await page.evaluate(() => [fixture.clicks, fixture.isMenuOpen()])).toEqual([0, false]);
      // The next tap is one.
      const { x, y } = await handle(page, 'b');
      await page.mouse.click(x, y);
      expect(await page.evaluate(() => fixture.isMenuOpen())).toBe(true);
    }));

  it('leaves a press that hardly moves a click', () =>
    on('plain', async (page) => {
      const { x, y } = await handle(page, 'b');
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 2, y + 2);
      await page.mouse.up();
      expect(await page.evaluate(() => fixture.isMenuOpen())).toBe(true);
      expect(await page.evaluate(() => fixture.moves)).toEqual([]);
    }));

  it('passes rows of another height and a row that is no item, and stops at the ends', () =>
    on('tall', async (page) => {
      // a 20, b 60 to 160, fixed 160, c 200, d 240
      // Inside the window: Playwright's Firefox lets go of the button outside it.
      await lift(page, 'd', -250);
      await expect.poll(() => top(page, 'd')).toBe(20);
      await expect.poll(() => top(page, 'a')).toBe(60);
      await expect.poll(() => top(page, 'b')).toBe(100);
      await expect.poll(() => top(page, 'c')).toBe(240);
      await page.mouse.up();
      expect(await order(page)).toBe('dab-c');
      await expect.poll(() => page.evaluate(() => fixture.running())).toBe(0);
      expect(await top(page, 'c')).toBe(240);
    }));

  it('goes back on Escape, which closes nothing else, and the release is no click', () =>
    on('plain', async (page) => {
      await lift(page, 'a', 60);
      await page.keyboard.press('Escape');
      await expect.poll(() => top(page, 'a')).toBe(20);
      const { x, y } = await handle(page, 'a');
      await page.mouse.move(x, y);
      await page.mouse.up();
      expect(
        await page.evaluate(() => [fixture.escapes, fixture.moves.length, fixture.isMenuOpen()])
      ).toEqual([0, 0, false]);
    }));

  it('goes on under the pointer when rows come, and when they are written into other nodes', () =>
    on('plain', async (page) => {
      await lift(page, 'b', 44);
      await expect.poll(() => top(page, 'b')).toBe(100);
      await page.evaluate(() => fixture.insert('a', 30));
      await frames(page);
      await expect.poll(() => top(page, 'b')).toBe(100);
      await page.evaluate(() => fixture.remove('x'));
      await page.evaluate(() => fixture.rewrite('bacd'));
      await frames(page);
      await expect.poll(() => top(page, 'b')).toBe(100);
      await expect.poll(() => top(page, 'a')).toBe(20);
      await page.mouse.up();
      expect(await page.evaluate(() => fixture.moves)).toEqual([
        { from: 0, id: 'b', nextId: 'd', previousId: 'c', to: 2 },
      ]);
    }));

  it('ends when the item goes, and the list still works', () =>
    on('plain', async (page) => {
      await lift(page, 'b', 44);
      await page.evaluate(() => fixture.remove('b'));
      await frames(page);
      await page.mouse.up();
      expect(await page.evaluate(() => fixture.moves)).toEqual([]);
      await lift(page, 'a', 44);
      await page.mouse.up();
      expect(await order(page)).toBe('cad');
    }));

  it('keeps the dropped order on the screen until the application shows it', () =>
    on('plain', async (page) => {
      await page.evaluate(() => (fixture.answer = 'later'));
      await lift(page, 'a', 50);
      await page.mouse.up();
      await expect.poll(() => page.evaluate(() => fixture.running())).toBe(0);
      const places = (): Promise<number[]> => Promise.all([...'abcd'].map((id) => top(page, id)));
      expect(await places()).toEqual([60, 20, 100, 140]);
      expect(await order(page)).toBe('abcd');
      await page.evaluate(() => fixture.show());
      expect(await places()).toEqual([60, 20, 100, 140]);
      expect(await order(page)).toBe('bacd');
    }));

  it('puts the item back when the move is refused, at once or later', () =>
    on('plain', async (page) => {
      await page.evaluate(() => (fixture.answer = 'refuse'));
      await lift(page, 'a', 50);
      await page.mouse.up();
      await expect.poll(() => top(page, 'a')).toBe(20);
      await page.evaluate(() => {
        fixture.answer = 'later';
        fixture.element.commit = () =>
          new Promise((_, reject) => setTimeout(() => reject(new Error('offline')), 50));
      });
      await expect.poll(() => page.evaluate(() => fixture.left())).toEqual(NOTHING);
      await lift(page, 'a', 50);
      await page.mouse.up();
      await expect.poll(() => top(page, 'a')).toBe(20);
      await expect.poll(() => top(page, 'b')).toBe(60);
      expect(await page.evaluate(() => fixture.moves.length)).toBe(2);
    }));

  it.each([
    ['slides it back and tints it', {}, 'now'],
    ['tints it after it jumped back, with reduced motion', { reducedMotion: 'reduce' }, 'now'],
    ['marks it in forced colors', { forcedColors: 'active' }, 'now'],
    ['slides it back from where it was dropped', {}, 'later'],
  ] as const)('when the save of a drop fails, %s', (_case, options, answer) =>
    on(
      'plain',
      async (page) => {
        await page.evaluate((how) => {
          fixture.answer = how;
          fixture.failSaves();
        }, answer);
        await lift(page, 'a', 50);
        await page.mouse.up();
        const playing = (kind: 'outlineStyle' | 'translate'): Promise<number[]> =>
          page.evaluate((which) => fixture.playing('a', which), kind);
        // The drop has settled, and the save is still to fail.
        await expect.poll(() => page.evaluate(() => fixture.running())).toBe(0);
        await expect.poll(() => playing('outlineStyle'), { interval: 20 }).toEqual([300]);
        const slides = (await playing('translate')).filter((duration) => duration > 1);
        if ('reducedMotion' in options) expect(slides).toEqual([]);
        else expect(slides).toHaveLength(1);
        expect(await page.evaluate(() => fixture.outline('a'))).toBe('solid');
        await expect.poll(() => top(page, 'a')).toBe(20);
        expect(await order(page)).toBe('abcd');
      },
      options
    )
  );

  it('works from right to left, where the handle is at the other side', () =>
    on('rtl', async (page) => {
      expect((await handle(page, 'd')).x).toBeLessThan(
        await page.evaluate(() => fixture.element.getBoundingClientRect().right - 150)
      );
      await lift(page, 'd', -50);
      await page.mouse.up();
      expect(await order(page)).toBe('abdc');
    }));

  it('animates nothing but the item under the pointer with reduced motion', () =>
    on(
      'plain',
      async (page) => {
        await lift(page, 'a', 50);
        await expect.poll(() => top(page, 'a')).toBe(66);
        expect(await top(page, 'b')).toBe(20);
        expect(await page.evaluate(() => fixture.running())).toBe(0);
        await page.mouse.up();
        expect(await page.evaluate(() => fixture.left())).toMatchObject({
          animations: 0,
          attributes: [],
        });
        expect(await top(page, 'a')).toBe(60);
      },
      { reducedMotion: 'reduce' }
    ));

  it.each([
    ['page', 'long', 'z', 400],
    ['box', 'box', 'p', 220],
  ] as const)(
    'scrolls the %s near its edge to the end of the list and no further',
    (_scroller, which, last, edge) =>
      on(which, async (page) => {
        const scrolled = (): Promise<number> =>
          page.evaluate(() => scrollY + document.querySelector('body > div')!.scrollTop);
        const { x } = await lift(page, 'a', 44);
        expect(await scrolled()).toBe(0);
        await page.mouse.move(x, edge - 2);
        // The last item has made room, so the end of the list is one row below its own.
        const end = async (): Promise<number> => (await top(page, last)) + 80;
        await expect.poll(end, { timeout: scaled(8000) }).toBeLessThanOrEqual(edge);
        const before = await scrolled();
        await frames(page);
        expect(await scrolled()).toBe(before);
        expect(await end()).toBeGreaterThan(edge - 25);
        // The last item can still be sliding.
        await expect
          .poll(async () => (await end()) - 40 - (await top(page, 'a')))
          .toBeCloseTo(0, 0);
        await page.mouse.up();
        expect((await order(page)).at(-1)).toBe('a');
      }),
    scaled(20_000)
  );

  it('ends with nothing left when the page loses the pointer, the focus or the element', () =>
    on('plain', async (page) => {
      const interruptions: readonly (() => void)[] = [
        () => window.dispatchEvent(new Event('blur')),
        () => fixture.touch('pointercancel', 'a', 0),
        () => fixture.element.releasePointerCapture(fixture.pointerId),
        () => fixture.element.parentElement!.append(fixture.element),
      ];
      for (const interrupt of interruptions) {
        await lift(page, 'a', 50);
        await page.evaluate(interrupt);
        // A capture that is let go is reported with the next event of the pointer.
        await page.mouse.move(300, 300);
        await expect.poll(() => page.evaluate(() => fixture.left())).toEqual(NOTHING);
        await page.mouse.up();
      }
      expect(await page.evaluate(() => fixture.moves)).toEqual([]);
    }));

  it('drags by the events of a finger, and gives up when a second one comes', () =>
    on('plain', async (page) => {
      // The pointer of the mouse, which the element can capture.
      await page.mouse.move(100, 300);
      await page.evaluate(() => {
        fixture.touch('pointerdown', 'a', 40);
        fixture.touch('pointermove', 'a', 47);
      });
      expect(await page.evaluate(() => fixture.element.className.includes('grabbing'))).toBe(false);
      await page.evaluate(() => {
        fixture.touch('pointermove', 'a', 48);
        fixture.touch('pointermove', 'a', 98);
      });
      await frames(page);
      expect(await top(page, 'a')).toBe(70);
      await page.evaluate(() => fixture.touch('pointerup', 'a', 98));
      expect(await order(page)).toBe('bacd');
      await page.evaluate(() => {
        fixture.touch('pointerdown', 'b', 40);
        fixture.touch('pointermove', 'b', 90);
        fixture.touch('pointerdown', 'c', 120, 2);
        fixture.touch('pointerup', 'b', 90);
      });
      expect(await order(page)).toBe('bacd');
    }));

  it('opens the menu on a tap', () =>
    on(
      'plain',
      async (page) => {
        const { x, y } = await handle(page, 'b');
        await page.touchscreen.tap(x, y);
        await expect.poll(() => page.evaluate(() => fixture.isMenuOpen())).toBe(true);
      },
      { hasTouch: true }
    ));

  it.runIf(name === 'chromium')('drags with a finger on the handle, and scrolls beside it', () =>
    on(
      'long',
      async (page) => {
        const cdp = await page.context().newCDPSession(page);
        const touch = (
          type: 'touchEnd' | 'touchMove' | 'touchStart',
          ...touchPoints: { id: number; x: number; y: number }[]
        ) => cdp.send('Input.dispatchTouchEvent', { touchPoints, type });
        const { x, y } = await handle(page, 'b');
        await touch('touchStart', { id: 1, x, y });
        for (let by = 10; by <= 90; by += 10) await touch('touchMove', { id: 1, x, y: y + by });
        await touch('touchEnd');
        expect(await order(page)).toMatch(/^acdb/);
        expect(
          await page.evaluate(() => [fixture.cancelled, fixture.isMenuOpen(), scrollY])
        ).toEqual([0, false, 0]);
        await touch('touchStart', { id: 1, x: 60, y: 300 });
        for (let by = 10; by <= 150; by += 10)
          await touch('touchMove', { id: 1, x: 60, y: 300 - by });
        await touch('touchEnd');
        await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(50);
        expect(await page.evaluate(() => fixture.moves.length)).toBe(1);
      },
      { hasTouch: true }
    )
  );
});
