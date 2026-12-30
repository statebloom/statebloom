// @vitest-environment node
//
// `openDrawer()` leaves no `transform` on its `<dialog>`, observed in real browser engines. A transformed
// element is the containing block of its `position: fixed` descendants, so a transform left behind by
// the slide animation would anchor fixed content in an open drawer to the drawer instead of the
// viewport. jsdom runs no animation and has no layout, so only a real engine shows it. The page is
// served under a policy with `style-src 'self'`, so a `style` attribute written to clear the transform
// would be a violation, which fails this file. The drawer source is bundled by Vite and served with
// the checked-in ui stylesheet from a loopback origin.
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

// The drawer's content is a `position: fixed; top: 0; left: 0` probe, so where the probe lands says
// what its containing block is: the viewport origin, or the dialog's padding box.
const entry = `
import { openDrawer } from ${JSON.stringify(drawerPath)};
window.openDrawer = (placement, direction) => {
  document.documentElement.dir = direction;
  const probe = document.createElement('div');
  probe.id = 'probe';
  probe.style.position = 'fixed';
  probe.style.top = '0';
  probe.style.left = '0';
  probe.style.width = '10px';
  probe.style.height = '10px';
  window.drawerClosed = false;
  window.handle = openDrawer({
    placement,
    heading: 'Panel',
    body: probe,
    onClose: () => {
      window.drawerClosed = true;
    },
  });
};
const frame = () => new Promise((ok) => requestAnimationFrame(ok));
const corner = () => {
  const box = document.querySelector('dialog').getBoundingClientRect();
  return { left: box.left, top: box.top };
};
const moved = (from, to) => from.left !== to.left || from.top !== to.top;
// The slide is read without waiting for a frame, since a loaded machine can leave a gap between two
// frames that is as long as the slide. Whatever animates the dialog is held half way through, its
// corner is read in the same task, and it is then finished.
const holdSlide = () => {
  const animations = document.querySelector('dialog').getAnimations();
  for (const animation of animations) {
    animation.pause();
    animation.currentTime = animation.effect.getComputedTiming().duration / 2;
  }
  const half = animations.length === 0 ? null : corner();
  return { half, finish: () => animations.forEach((animation) => animation.finish()) };
};
// Ends the slide-in and says whether it had the dialog away from where it rests.
window.settleDrawer = () => {
  const { half, finish } = holdSlide();
  finish();
  return half !== null && moved(half, corner());
};
// Presses close, then reports the corner the dialog was at before the press and just after it, and
// whether the close moves it from there.
window.closeDrawer = async () => {
  const before = corner();
  document.querySelector('[data-dialog-close]').click();
  for (let tick = 0; tick < 4; tick += 1) await Promise.resolve();
  const first = window.drawerClosed ? before : corner();
  const { half, finish } = holdSlide();
  const slid = half !== null && moved(before, half);
  finish();
  while (!window.drawerClosed) await frame();
  return { before, first, slid };
};
window.snapshotDrawer = () => {
  const dialog = document.querySelector('dialog');
  const probe = document.getElementById('probe').getBoundingClientRect();
  return {
    open: dialog.open,
    probe: { left: probe.left, top: probe.top },
    transform: getComputedStyle(dialog).transform,
    inlineTransform: dialog.style.transform,
  };
};
// A snapshot a few frames on, once a transform dropped after the slide ended is gone.
window.settledSnapshot = async () => {
  for (let extra = 0; extra < 3; extra += 1) await frame();
  return window.snapshotDrawer();
};
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>drawer transform fixture</title>
<link rel="stylesheet" href="/styles.css">
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-drawer-transform-')), 'entry.ts');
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

const motions = [
  ['full motion', 'no-preference'],
  ['reduced motion', 'reduce'],
] as const;

type Placement = 'block-end' | 'inline-end' | 'inline-start';
type Direction = 'ltr' | 'rtl';

// One placement and direction: `slide()` is the only code under test here and it never reads either.
// They only choose the keyframes, which `drawer.a11y.test.ts` pins for every combination. The right-to-left
// inline end exercises the direction-aware path too.
const placement: Placement = 'inline-end';
const direction: Direction = 'rtl';

interface DrawerPage {
  closeDrawer: () => Promise<CloseRun>;
  drawerClosed: boolean;
  handle?: { dispose: () => void };
  openDrawer: (placement: string, direction: string) => void;
  settleDrawer: () => boolean;
  settledSnapshot: () => Promise<Snapshot>;
  snapshotDrawer: () => Snapshot;
}

interface Corner {
  readonly left: number;
  readonly top: number;
}

interface CloseRun {
  /** The dialog's corner just before the close control was pressed. */
  readonly before: Corner;
  /** Its corner right after the press, before another frame. */
  readonly first: Corner;
  /** Whether it moved while the close ran. */
  readonly slid: boolean;
}

interface Snapshot {
  /** The dialog's inline `transform`. */
  readonly inlineTransform: string;
  /** Whether the dialog is open. */
  readonly open: boolean;
  /** The probe's top-left corner, in viewport coordinates. */
  readonly probe: Corner;
  /** The dialog's computed `transform`. */
  readonly transform: string;
}

let server: PolicyPage;

beforeAll(async () => {
  const code = await bundle();
  server = await servePolicyPage({ '/': fixture, '/bundle.js': code, '/styles.css': stylesheet });
}, 60_000);

afterAll(() => server?.close());

/** Opens a drawer and finishes its slide-in, when one runs. `slid` says whether it moved the
 * dialog. */
const openAndSettle = (
  page: Page,
  placement: Placement,
  direction: Direction
): Promise<{ settled: Snapshot; slid: boolean }> =>
  page.evaluate(
    async ([where, dir]) => {
      const g = globalThis as unknown as DrawerPage;
      g.openDrawer(where, dir);
      const slid = g.settleDrawer();
      return { slid, settled: await g.settledSnapshot() };
    },
    [placement, direction] as const
  );

const waitClosed = (page: Page): Promise<unknown> =>
  page.waitForFunction(
    () => (globalThis as unknown as DrawerPage).drawerClosed === true,
    undefined,
    {
      timeout: scaled(10_000),
    }
  );

const settledSnapshot = (page: Page): Promise<Snapshot> =>
  page.evaluate(() => (globalThis as unknown as DrawerPage).settledSnapshot());

describe.each(engines)('drawer() transform in %s', (_name, type) => {
  let browser: Browser | undefined;

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  describe.each(motions)('%s', (_label, reducedMotion) => {
    const reduced = reducedMotion === 'reduce';
    let context: BrowserContext | undefined;
    let page: Page;

    beforeAll(async () => {
      context = await browser!.newContext({
        viewport: { width: 800, height: 600 },
        reducedMotion,
      });
      page = await context.newPage();
      await page.goto(server.url);
      await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
    }, scaled(60_000));

    // Close the page, then the context, each independent of the others so a failed launch (or a close
    // that throws) cannot leave the process running.
    afterAll(async () => {
      await page?.close().catch(() => undefined);
      await context?.close().catch(() => undefined);
    }, scaled(30_000));

    afterEach(async () => {
      await page.evaluate(() => {
        (globalThis as unknown as DrawerPage).handle?.dispose();
        document.querySelectorAll('sb-dialog').forEach((element) => element.remove());
      });
    });

    it('leaves the dialog without a transform once it has opened, so fixed content sits at the viewport origin', async () => {
      const { slid, settled } = await openAndSettle(page, placement, direction);
      // Under full motion the dialog must really have slid in, or the checks below prove nothing.
      expect(slid).toBe(!reduced);
      expect(settled.open).toBe(true);
      expect(settled.transform).toBe('none');
      expect(settled.inlineTransform).toBe('');
      expect(settled.probe).toEqual({ left: 0, top: 0 });
    });

    it('still slides out from where it rests, then ends closed with no transform', async () => {
      await openAndSettle(page, placement, direction);
      const run = await page.evaluate(() => (globalThis as unknown as DrawerPage).closeDrawer());
      expect(run.slid).toBe(!reduced);
      // The exit starts at the resting position the open ended in.
      expect(run.first).toEqual(run.before);
      const closed = await settledSnapshot(page);
      expect(closed.open).toBe(false);
      expect(closed.transform).toBe('none');
      expect(closed.inlineTransform).toBe('');
    });

    it('leaves no transform when it is closed while the open animation is still running', async () => {
      await page.evaluate(
        async ([where, dir]) => {
          const g = globalThis as unknown as DrawerPage;
          g.openDrawer(where, dir);
          await new Promise((ok) => requestAnimationFrame(ok));
          await g.closeDrawer();
        },
        [placement, direction] as const
      );
      await waitClosed(page);
      const closed = await settledSnapshot(page);
      expect(closed.open).toBe(false);
      expect(closed.transform).toBe('none');
      expect(closed.inlineTransform).toBe('');
    });
  });
});
