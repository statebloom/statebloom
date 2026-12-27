// @vitest-environment node
//
// `drawer()` leaves no `transform` on its `<dialog>`, observed in real browser engines. A transformed
// element is the containing block of its `position: fixed` descendants, so a transform left behind by
// the slide animation would anchor fixed content in an open drawer to the drawer instead of the
// viewport. jsdom runs no animation and has no layout, so only a real engine shows it. The page is
// served with `Content-Security-Policy: style-src 'self'`, so a `style` attribute written to clear the
// transform would be a violation, recorded here. The drawer source is bundled by Vite and served with
// the checked-in ui stylesheet from a loopback origin.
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

const CSP = "style-src 'self'";

// The drawer's content is a `position: fixed; top: 0; left: 0` probe, so where the probe lands says
// what its containing block is: the viewport origin, or the dialog's padding box.
const entry = `
import { drawer } from ${JSON.stringify(drawerPath)};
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
  window.handle = drawer({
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
// Frames the slide-in until the dialog has stopped moving: resolves once its corner has held still for
// five frames, and, when motion is expected, only after it has been seen moving. The geometry, not
// the element's animation list, says when the slide is over, so the check does not depend on how the
// drawer drives it.
window.settleDrawer = async (expectMotion) => {
  let last = corner();
  let slid = false;
  let still = 0;
  for (let frames = 0; frames < 600; frames += 1) {
    await frame();
    const now = corner();
    if (moved(last, now)) {
      slid = true;
      still = 0;
    } else {
      still += 1;
    }
    last = now;
    if (still >= 5 && (slid || !expectMotion)) {
      // A few more frames, so a transform left behind after the slide would show.
      for (let extra = 0; extra < 3; extra += 1) await frame();
      return slid;
    }
  }
  throw new Error('the drawer never settled');
};
// Presses close, then reports the corner the dialog was at before the press and just after it, and
// whether it moved at all while the close ran.
window.closeDrawer = async () => {
  const before = corner();
  document.querySelector('[data-overlay-close]').click();
  for (let tick = 0; tick < 4; tick += 1) await Promise.resolve();
  const first = window.drawerClosed ? before : corner();
  let slid = false;
  while (!window.drawerClosed) {
    await frame();
    if (!window.drawerClosed && moved(before, corner())) slid = true;
  }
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

// Runs before any page script, so it records violations from the first render on.
const recordViolations = (): void => {
  const g = globalThis as unknown as { violations: string[] };
  g.violations = [];
  document.addEventListener('securitypolicyviolation', (event) => {
    g.violations.push(`${event.violatedDirective} ${event.blockedURI}`);
  });
};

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
  handle?: { destroy: () => void };
  openDrawer: (placement: string, direction: string) => void;
  settleDrawer: (expectMotion: boolean) => Promise<boolean>;
  settledSnapshot: () => Promise<Snapshot>;
  snapshotDrawer: () => Snapshot;
  violations: string[];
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

let server: Server;
let code: string;

beforeAll(async () => {
  code = await bundle();
  server = createServer((req, res) => {
    res.setHeader('content-security-policy', CSP);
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

/** Opens a drawer and returns once its slide-in has finished (at once when none runs). `slid` says
 * whether the dialog was seen moving. */
const openAndSettle = (
  page: Page,
  placement: Placement,
  direction: Direction,
  expectMotion: boolean
): Promise<{ settled: Snapshot; slid: boolean }> =>
  page.evaluate(
    async ([where, dir, motion]) => {
      const g = globalThis as unknown as DrawerPage;
      g.openDrawer(where, dir);
      const slid = await g.settleDrawer(motion);
      return { slid, settled: g.snapshotDrawer() };
    },
    [placement, direction, expectMotion] as const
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

const violations = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    // A violation event is dispatched from a task the engine queues, and a clean run has no event
    // to await, so give any pending one a short real-time window to land before reading.
    await new Promise((ok) => setTimeout(ok, 50));
    return (globalThis as unknown as DrawerPage).violations;
  });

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
      await context.addInitScript(recordViolations);
      page = await context.newPage();
      const { port } = server.address() as AddressInfo;
      await page.goto(`http://127.0.0.1:${port}/`);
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
        (globalThis as unknown as DrawerPage).handle?.destroy();
        document.querySelectorAll('sb-overlay').forEach((element) => element.remove());
      });
    });

    it('leaves the dialog without a transform once it has opened, so fixed content sits at the viewport origin', async () => {
      const { slid, settled } = await openAndSettle(page, placement, direction, !reduced);
      // Under full motion the dialog must really have slid in, or the checks below prove nothing.
      expect(slid).toBe(!reduced);
      expect(settled.open).toBe(true);
      expect(settled.transform).toBe('none');
      expect(settled.inlineTransform).toBe('');
      expect(settled.probe).toEqual({ left: 0, top: 0 });
      expect(await violations(page)).toEqual([]);
    });

    it('still slides out from where it rests, then ends closed with no transform', async () => {
      await openAndSettle(page, placement, direction, !reduced);
      const run = await page.evaluate(() => (globalThis as unknown as DrawerPage).closeDrawer());
      expect(run.slid).toBe(!reduced);
      // The exit starts at the resting position the open ended in.
      expect(run.first).toEqual(run.before);
      const closed = await settledSnapshot(page);
      expect(closed.open).toBe(false);
      expect(closed.transform).toBe('none');
      expect(closed.inlineTransform).toBe('');
      expect(await violations(page)).toEqual([]);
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
      expect(await violations(page)).toEqual([]);
    });
  });
});
