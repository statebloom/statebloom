// @vitest-environment node
//
// `openDrawer({ swipeable: true })` on a touch screen, in real engines with the checked-in ui stylesheet: where
// the drawer rests, what a swipe closes and what it leaves open, with motion and without (ADR-0049 §8).
//
// Only Chromium can be sent a moving finger, over the DevTools protocol, and its tests are at the end. In the
// others a `touchstart` event stands for the finger and the test scrolls in its place, so what they prove is
// what the drawer does with a scroll, and not that a finger causes one. That was checked on an iPhone (#1161).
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

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const drawerPath = resolve(here, 'drawer.ts');
const stylesheet = readFileSync(resolve(here, '../styles.css'), 'utf8');

const entry = `
import { openDrawer } from ${JSON.stringify(drawerPath)};
const box = (height, width) => {
  const element = document.createElement('div');
  element.style.height = height;
  element.style.width = width;
  return element;
};
window.open = (placement, direction, options = {}) => {
  document.documentElement.dir = direction;
  const body = document.createElement('div');
  const field = document.createElement('input');
  field.setAttribute('aria-label', 'Title');
  const sideways = box('40px', '200px');
  sideways.id = 'sideways';
  sideways.style.overflowX = 'auto';
  sideways.append(box('20px', '900px'));
  const text = box('1500px', 'auto');
  text.id = 'text';
  body.append(field, sideways, text);
  window.closes = 0;
  document.querySelector('#trigger').focus();
  window.handle = openDrawer({
    placement, heading: 'Filters', body, swipeable: true,
    onClose: () => { window.closes += 1; window.handle.dispose(); },
    ...options,
  });
  // The enter has its own tests.
  window.surface().getAnimations().forEach((animation) => animation.finish());
};
window.surface = () => document.querySelector('[data-dialog-surface]');
window.scroller = () => window.surface().parentElement.parentElement;
window.scrim = () => window.scroller().previousElementSibling;
window.content = () => document.querySelector('[data-dialog-content]');
window.frames = async (count) => {
  for (let i = 0; i < count; i += 1) await new Promise((ok) => requestAnimationFrame(ok));
};
// One object for all events of the finger, as Safari has done.
const point = { clientX: 0, clientY: 0 };
window.touch = (type, target, x, y) => {
  Object.assign(point, { clientX: x, clientY: y });
  const event = new Event(type, { bubbles: true, composed: true });
  Object.defineProperties(event, {
    changedTouches: { value: [point] },
    touches: { value: type === 'touchstart' ? [point] : [] },
  });
  target.dispatchEvent(event);
};
// The scroll position at which the drawer has left the screen.
window.away = () => {
  const empty = window.scroller().firstElementChild;
  return { left: empty.offsetLeft, top: empty.offsetTop };
};
window.ready = true;
`;

const fixture = `<!doctype html><html lang="en"><meta charset="utf-8"><title>drawer swipe fixture</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/styles.css">
<script type="module" src="/bundle.js"></script>
<button id="trigger" type="button">Open</button></html>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-drawer-swipe-')), 'entry.ts');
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

type Placement = 'block-end' | 'inline-end' | 'inline-start';
type Direction = 'ltr' | 'rtl';
type Edge = 'bottom' | 'left' | 'right';

interface Options {
  readonly persistent?: boolean;
}

interface FixtureWindow {
  away: () => { left: number; top: number };
  closes: number;
  content: () => HTMLElement;
  frames: (count: number) => Promise<void>;
  handle: { dispose: () => void; update: (options: Options) => void };
  open: (placement: Placement, direction: Direction, options?: Options) => void;
  scrim: () => HTMLElement;
  scroller: () => HTMLElement;
  surface: () => HTMLElement;
  touch: (type: 'touchend' | 'touchstart', target: Element, x: number, y: number) => void;
}

const WIDTH = 400;
const HEIGHT = 700;

const edges: readonly (readonly [Placement, Direction, Edge])[] = [
  ['block-end', 'ltr', 'bottom'],
  ['block-end', 'rtl', 'bottom'],
  ['inline-end', 'ltr', 'right'],
  ['inline-end', 'rtl', 'left'],
  ['inline-start', 'ltr', 'left'],
  ['inline-start', 'rtl', 'right'],
];

/** The way a finger goes to push a drawer out through its edge. */
const OUTWARDS: Record<Edge, readonly [number, number]> = {
  bottom: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

let server: PolicyPage;

beforeAll(async () => {
  const code = await bundle();
  server = await servePolicyPage({ '/': fixture, '/bundle.js': code, '/styles.css': stylesheet });
}, 60_000);

afterAll(() => server?.close());

function usePage(
  type: BrowserType,
  reducedMotion: 'no-preference' | 'reduce',
  hasTouch = true
): () => Page {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext({
      hasTouch,
      reducedMotion,
      viewport: { width: WIDTH, height: HEIGHT },
    });
    page = await context.newPage();
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  }, scaled(60_000));

  afterAll(async () => {
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  afterEach(async () => {
    await page.evaluate(() => {
      (globalThis as unknown as FixtureWindow).handle?.dispose();
    });
    await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  });

  return () => page;
}

const open = (
  page: Page,
  placement: Placement,
  direction: Direction = 'ltr',
  options: Options = {}
): Promise<void> =>
  page.evaluate(
    ([where, dir, rest]) => (globalThis as unknown as FixtureWindow).open(where, dir, rest),
    [placement, direction, options] as const
  );

const closes = (page: Page): Promise<number> =>
  page.evaluate(() => (globalThis as unknown as FixtureWindow).closes);

const waitForClose = (page: Page): Promise<unknown> =>
  page.waitForFunction(() => (globalThis as unknown as FixtureWindow).closes > 0);

/** The sides of the viewport the drawer is flush with. */
const restsOn = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const box = (globalThis as unknown as FixtureWindow).surface().getBoundingClientRect();
    const near = (a: number, b: number): boolean => Math.abs(a - b) < 1;
    return [
      near(box.top, 0) ? 'top' : '',
      near(box.right, innerWidth) ? 'right' : '',
      near(box.bottom, innerHeight) ? 'bottom' : '',
      near(box.left, 0) ? 'left' : '',
    ].filter((side) => side !== '');
  });

/** The sides a drawer at `edge` is flush with on a screen of this width: the side drawers fill a phone. */
const sides = (edge: Edge, width = WIDTH): string[] => {
  if (edge === 'bottom') return ['right', 'bottom', 'left'];
  if (width <= 448) return ['top', 'right', 'bottom', 'left'];
  return ['top', edge, 'bottom'].sort(
    (a, b) =>
      ['top', 'right', 'bottom', 'left'].indexOf(a) - ['top', 'right', 'bottom', 'left'].indexOf(b)
  );
};

/** Sends the events of a finger that goes from the middle of `selector` by `x` and `y`. */
const fingerEvents = (page: Page, selector: string, x: number, y: number): Promise<void> =>
  page.evaluate(
    async ([where, right, down]) => {
      const g = globalThis as unknown as FixtureWindow;
      const target = document.querySelector(where)!;
      g.touch('touchstart', target, 200, 300);
      g.touch('touchend', target, 200 + right, 300 + down);
      await g.frames(2);
    },
    [selector, x, y] as const
  );

describe.each(engines)('a swipeable drawer in %s', (name, type) => {
  describe('with motion', () => {
    const page = usePage(type, 'no-preference');

    it.each(edges)('%s in %s rests on its edge, also on a turned screen', async (at, dir, edge) => {
      await open(page(), at, dir);
      expect(await restsOn(page())).toEqual(sides(edge));
      await page().setViewportSize({ width: HEIGHT, height: WIDTH });
      await expect.poll(() => restsOn(page())).toEqual(sides(edge, HEIGHT));
    });

    it.each(edges)('%s in %s closes once a finger has moved it away', async (at, dir) => {
      await open(page(), at, dir);
      const exit = await page().evaluate(async () => {
        const g = globalThis as unknown as FixtureWindow;
        const surface = g.surface();
        let animated = 0;
        const { animate } = surface;
        surface.animate = (...args) => {
          animated += 1;
          return animate.apply(surface, args);
        };
        // WebKit drops a smooth scroll that starts in the frame of the first layout.
        await g.frames(2);
        g.touch('touchstart', surface, 200, 300);
        g.scroller().scrollTo({ ...g.away(), behavior: 'smooth' });
        while (g.closes === 0) await g.frames(1);
        return { animated, focused: document.activeElement?.id };
      });
      // It is off the screen already: a slide would keep the page waiting for nothing.
      expect(exit).toEqual({ animated: 0, focused: 'trigger' });
      expect(await closes(page())).toBe(1);
      expect(await page().locator('sb-dialog').count()).toBe(0);
    });

    it.each(edges)('%s in %s takes back a scroll that is no finger', async (at, dir, edge) => {
      await open(page(), at, dir);
      await page().evaluate(async () => {
        const g = globalThis as unknown as FixtureWindow;
        // One finger before it: what counts is the last input.
        g.touch('touchstart', g.surface(), 200, 300);
        g.surface().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'PageUp' }));
        g.scroller().scrollTo({ ...g.away(), behavior: 'instant' });
        await g.frames(4);
      });
      expect(await closes(page())).toBe(0);
      expect(await restsOn(page())).toEqual(sides(edge));
    });

    it('dims the page less the further the drawer is out', async () => {
      await open(page(), 'block-end');
      const opacity = await page().evaluate(async () => {
        const g = globalThis as unknown as FixtureWindow;
        const scroller = g.scroller();
        // Without snapping it stays where the test puts it, as it does under a finger.
        scroller.style.scrollSnapType = 'none';
        g.touch('touchstart', g.surface(), 200, 300);
        scroller.scrollTop -= g.surface().offsetHeight / 2;
        await g.frames(3);
        return Number(getComputedStyle(g.scrim()).opacity);
      });
      expect(opacity).toBeCloseTo(0.5, 1);
    });

    it('slides out when it is closed with its button or a tap outside', async () => {
      for (const close of ['button', 'outside'] as const) {
        await open(page(), 'block-end');
        if (close === 'button') await page().locator('[data-dialog-close]').tap();
        else await page().touchscreen.tap(200, 50);
        await waitForClose(page());
        expect(await closes(page()), close).toBe(1);
      }
    });

    it('turns half way out, also where the drawer is smaller than the screen', async () => {
      await page().setViewportSize({ width: 1000, height: 900 });
      for (const at of ['block-end', 'inline-start', 'inline-end'] as const) {
        await open(page(), at);
        const [way, size] = await page().evaluate(async () => {
          const g = globalThis as unknown as FixtureWindow;
          await g.frames(2);
          const { clientHeight, clientWidth, scrollHeight, scrollWidth } = g.scroller();
          const { offsetHeight, offsetWidth } = g.surface();
          return scrollHeight > clientHeight
            ? [scrollHeight - clientHeight, offsetHeight]
            : [scrollWidth - clientWidth, offsetWidth];
        });
        expect(way, at).toBe(size);
        await page().evaluate(() => (globalThis as unknown as FixtureWindow).handle.dispose());
      }
    });

    it('moves the surface with its slide, and not the dialog around it', async () => {
      await open(page(), 'inline-end');
      const animated = await page().evaluate(async () => {
        const g = globalThis as unknown as FixtureWindow;
        document.querySelector<HTMLElement>('[data-dialog-close]')!.click();
        await Promise.resolve();
        return [g.surface(), document.querySelector('dialog')!].map(
          (element) => element.getAnimations().length
        );
      });
      expect(animated).toEqual([1, 0]);
    });

    it('cannot be swiped while it is persistent, and can again after an update', async () => {
      await open(page(), 'block-end', 'ltr', { persistent: true });
      const overflow = (): Promise<string> =>
        page().evaluate(
          () => getComputedStyle((globalThis as unknown as FixtureWindow).scroller()).overflowY
        );
      expect(await overflow()).toBe('hidden');
      await page().evaluate(async () => {
        const g = globalThis as unknown as FixtureWindow;
        g.touch('touchstart', g.surface(), 200, 300);
        g.scroller().scrollTo({ ...g.away(), behavior: 'instant' });
        await g.frames(4);
      });
      // Even where something does move it away, it comes back.
      expect(await closes(page())).toBe(0);
      expect(await restsOn(page())).toEqual(sides('bottom'));

      await page().evaluate(() =>
        (globalThis as unknown as FixtureWindow).handle.update({ persistent: false })
      );
      await expect.poll(overflow).toBe('auto');
    });

    it('leaves the height of an on-screen keyboard free', async () => {
      await open(page(), 'block-end');
      const box = await page().evaluate(async () => {
        const g = globalThis as unknown as FixtureWindow;
        const viewport = visualViewport!;
        Object.defineProperty(viewport, 'height', { configurable: true, value: innerHeight - 400 });
        viewport.dispatchEvent(new Event('resize'));
        await g.frames(1);
        const { bottom, top } = g.surface().getBoundingClientRect();
        Reflect.deleteProperty(viewport, 'height');
        return { bottom, top };
      });
      expect(box.bottom).toBeCloseTo(HEIGHT - 400, 0);
      expect(box.top).toBeGreaterThanOrEqual(0);
    });

    it('closes without `requestClose()` too', async () => {
      await open(page(), 'block-end');
      await page().evaluate(async () => {
        const g = globalThis as unknown as FixtureWindow;
        Object.defineProperty(document.querySelector('dialog')!, 'requestClose', {
          value: undefined,
        });
        await g.frames(2);
        g.touch('touchstart', g.surface(), 200, 300);
        g.scroller().scrollTo({ ...g.away(), behavior: 'smooth' });
      });
      await waitForClose(page());
      expect(await closes(page())).toBe(1);
    });
  });

  describe('under reduced motion', () => {
    const page = usePage(type, 'reduce');

    it.each(edges)('%s in %s stays still and fades after a swipe', async (at, dir, edge) => {
      await open(page(), at, dir);
      const [x, y] = OUTWARDS[edge];
      const seen = await page().evaluate(
        async ([right, down]) => {
          const g = globalThis as unknown as FixtureWindow;
          const surface = g.surface();
          const { overflowX, overflowY } = getComputedStyle(g.scroller());
          g.touch('touchstart', g.content(), 200, 300);
          g.touch('touchend', g.content(), 200 + right * 100, 300 + down * 100);
          const properties = surface
            .getAnimations()
            .flatMap((animation) => (animation.effect as KeyframeEffect).getKeyframes())
            .flatMap((frame) => ['opacity', 'transform'].filter((property) => property in frame));
          return { overflow: [overflowX, overflowY], properties: [...new Set(properties)] };
        },
        [x, y] as const
      );
      expect(seen).toEqual({ overflow: ['hidden', 'hidden'], properties: ['opacity'] });
      await waitForClose(page());
      expect(await closes(page())).toBe(1);
    });

    it.each(edges)('%s in %s stays open for any other swipe', async (at, dir, edge) => {
      await open(page(), at, dir);
      const [x, y] = OUTWARDS[edge];
      const content = '[data-dialog-content]';
      await fingerEvents(page(), content, -x * 200, -y * 200);
      await fingerEvents(page(), content, y * 200, x * 200);
      await fingerEvents(page(), content, x * 40, y * 40);
      await fingerEvents(page(), 'dialog input', x * 200, y * 200);
      await fingerEvents(page(), '#sideways', x * 200, y * 200);
      expect(await closes(page())).toBe(0);
    });

    it('scrolled content keeps a swipe down, and not one to the side', async () => {
      const scrollDown = (): Promise<void> =>
        page().evaluate(() => {
          (globalThis as unknown as FixtureWindow).content().scrollTop = 200;
        });
      await open(page(), 'block-end');
      await scrollDown();
      await fingerEvents(page(), '#text', 0, 200);
      expect(await closes(page())).toBe(0);
      await page().evaluate(() => (globalThis as unknown as FixtureWindow).handle.dispose());

      await open(page(), 'inline-end');
      await scrollDown();
      await fingerEvents(page(), '#text', 200, 0);
      await waitForClose(page());
    });

    it('a persistent drawer stays open', async () => {
      await open(page(), 'block-end', 'ltr', { persistent: true });
      await fingerEvents(page(), '[data-dialog-content]', 0, 200);
      expect(await closes(page())).toBe(0);
    });
  });

  describe('without a touch screen', () => {
    const page = usePage(type, 'no-preference', false);

    it('has nothing that a wheel could scroll away', async () => {
      await open(page(), 'block-end');
      const overflow = await page().evaluate(
        () => getComputedStyle((globalThis as unknown as FixtureWindow).scroller()).overflowY
      );
      // Chromium and WebKit report the pointers of the machine, which may have a touch screen.
      const coarse = await page().evaluate(() => matchMedia('(any-pointer: coarse)').matches);
      expect(overflow).toBe(coarse ? 'auto' : 'hidden');
    });
  });

  if (name !== 'chromium') return;

  describe('under a real finger', () => {
    const page = usePage(type, 'no-preference');

    /** Moves a finger from the point `from` by `x` and `y` in steps of a frame, and lifts it once it has
     * stopped, so that it throws nothing. */
    async function drag(
      from: readonly [number, number],
      [x, y]: readonly [number, number]
    ): Promise<void> {
      const cdp = await page().context().newCDPSession(page());
      const at = (part: number) => [{ x: from[0] + x * part, y: from[1] + y * part }];
      await cdp.send('Input.dispatchTouchEvent', { touchPoints: at(0), type: 'touchStart' });
      for (let step = 1; step <= 12; step += 1) {
        await cdp.send('Input.dispatchTouchEvent', {
          touchPoints: at(step / 12),
          type: 'touchMove',
        });
        await page().evaluate(() => (globalThis as unknown as FixtureWindow).frames(1));
      }
      await page().evaluate(() => (globalThis as unknown as FixtureWindow).frames(12));
      await cdp.send('Input.dispatchTouchEvent', { touchPoints: [], type: 'touchEnd' });
      await cdp.detach();
    }

    it.each(edges)('%s in %s follows it out', async (at, dir, edge) => {
      await open(page(), at, dir);
      const [x, y] = OUTWARDS[edge];
      // From the heading, towards the edge.
      await drag([200 - x * 150, edge === 'bottom' ? 290 : 60], [x * 300, y * 380]);
      await waitForClose(page());
      expect(await closes(page())).toBe(1);
    });

    it('comes back after a short drag', async () => {
      await open(page(), 'block-end');
      await drag([200, 290], [0, 40]);
      await expect.poll(() => restsOn(page())).toEqual(sides('bottom'));
      expect(await closes(page())).toBe(0);
    });

    it(
      'scrolls content that is not at its top, and moves with a pull from there',
      async () => {
        await open(page(), 'block-end');
        const scrollTop = (): Promise<number> =>
          page().evaluate(() => (globalThis as unknown as FixtureWindow).content().scrollTop);
        await page().evaluate(() => {
          (globalThis as unknown as FixtureWindow).content().scrollTop = 600;
        });
        await drag([200, 400], [0, 250]);
        expect(await scrollTop()).toBeLessThan(500);
        expect(await closes(page())).toBe(0);
        expect(await restsOn(page())).toEqual(sides('bottom'));
        await page().evaluate(() => (globalThis as unknown as FixtureWindow).handle.dispose());

        await open(page(), 'block-end');
        await drag([200, 400], [0, 290]);
        await waitForClose(page());
      },
      scaled(20_000)
    );

    it('moves only a sideways scroller that it starts on', async () => {
      await open(page(), 'inline-start');
      const box = await page().locator('#sideways').boundingBox();
      await drag([box!.x + 180, box!.y + 10], [-150, 0]);
      expect(await closes(page())).toBe(0);
      expect(
        await page().evaluate(() => document.querySelector('#sideways')!.scrollLeft)
      ).toBeGreaterThan(50);
    });
  });
});
