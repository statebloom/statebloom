// @vitest-environment node
//
// Fragment navigation through `createHistoryNavigator`, observed in a real Chromium page, and what
// engines could differ in (the last block) in Chromium, Firefox and WebKit
// (geometry and scroll position, not `scrollTo` call counts). The router source is bundled by Vite
// and served from a loopback HTTP origin together with a tall fixture document, so the History API,
// the platform's fragment semantics, scroll restoration and the Navigation API are the real ones.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const navigatorPath = resolve(here, 'navigator.ts');
const urlCodecPath = resolve(here, 'url-codec.ts');

const entry = `
import { createHistoryNavigator, createNavigationApiNavigator } from ${JSON.stringify(navigatorPath)};
import { bindUrlCodec, urlCodec } from ${JSON.stringify(urlCodecPath)};
globalThis.routerUnderTest = {
  bindUrlCodec,
  createHistoryNavigator,
  createNavigationApiNavigator,
  urlCodec,
};
`;

// Targets sit far below the fold. `ids` covers a plain id, a percent-encoded fragment whose decoded
// form is the id (`%C3%BCber` -> `über`), and an id that literally contains a percent escape
// (`a%20b`), which the platform matches verbatim before it tries decoding.
const fixture = `<!doctype html><meta charset="utf-8"><title>router fragment fixture</title>
<h1>Router fragment navigation</h1>
<div style="height:1800px"></div><h2 id="target">Fragment target</h2>
<div style="height:1800px"></div><h2 id="über">Encoded target</h2>
<div style="height:1800px"></div><h2 id="a%20b">Literal percent target</h2>
<div style="height:1800px"></div><a name="legacy">Named anchor</a>
<div style="height:1800px"></div>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  // `write: false` keeps the output in memory; the entry file is only read during `build`, so the
  // directory is removed as soon as it returns or throws.
  const dir = mkdtempSync(join(tmpdir(), 'sb-router-'));
  let result: Awaited<ReturnType<typeof build>>;
  try {
    const entryFile = join(dir, 'entry.ts');
    writeFileSync(entryFile, entry);
    result = await build({
      configFile: false,
      envFile: false,
      logLevel: 'silent',
      root: here,
      build: { write: false, target: 'esnext', minify: false, rollupOptions: { input: entryFile } },
    });
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
    'output' in r ? r.output : []
  );
  const chunk = outputs.find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  return chunk.code;
}

interface Observation {
  readonly hash: string;
  readonly historyLength: number;
  readonly historyLengthBefore: number;
  readonly pathname: string;
  readonly routerHash: string;
  readonly routerPathname: string;
  readonly routerSearch: string;
  readonly scrollY: number;
  readonly search: string;
  readonly state: unknown;
  readonly targetTop: number | null;
}

interface Scenario {
  readonly kind?: 'history' | 'navigation-api';
  /** The element whose viewport offset is reported afterwards. */
  readonly observe: string;
  readonly replace?: boolean;
  /** Where the page starts, as a path+search; the viewport starts scrolled to `startScroll`. */
  readonly start?: string;
  readonly startScroll?: number;
  readonly state?: unknown;
  readonly target: string;
}

let server: Server;
let origin: string;
let browser: Browser | undefined;
// The browser launch is shared; every test gets its own context and page, so history entries,
// scroll position, navigator listeners and URL never leak between tests.
let context: BrowserContext | undefined;
let page: Page;

beforeAll(async () => {
  const code = await bundle();
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(code);
    } else {
      res.setHeader('content-type', 'text/html');
      res.end(fixture);
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address() as AddressInfo;
  origin = `http://127.0.0.1:${port}`;
  browser = await chromium.launch({ timeout: scaled(30_000) });
}, scaled(60_000));

beforeEach(async () => {
  context = await browser?.newContext({ viewport: { width: 800, height: 600 } });
  if (context === undefined) throw new Error('browser did not launch');
  page = await context.newPage();
  await page.goto(`${origin}/repro`, { timeout: scaled(30_000) });
  await page.waitForFunction(() => 'routerUnderTest' in globalThis, undefined, {
    timeout: scaled(30_000),
  });
}, scaled(60_000));

// Closing the context closes its page. Each close is independent so one that throws cannot leave
// the browser process running.
afterEach(async () => {
  await context?.close().catch(() => undefined);
  context = undefined;
}, scaled(30_000));

afterAll(async () => {
  await browser?.close().catch(() => undefined);
  server?.close();
}, scaled(30_000));

/** Reset the page, navigate through the router, let two frames pass (as a user would see it). */
async function navigateIn(scenario: Scenario): Promise<Observation> {
  return page.evaluate(async (s) => {
    const under = (
      globalThis as unknown as {
        routerUnderTest: {
          createHistoryNavigator(): RouterLike;
          createNavigationApiNavigator(): RouterLike;
        };
      }
    ).routerUnderTest;
    interface RouterLike {
      getLocation(): { hash: string; pathname: string; search: string; state: unknown };
      navigate(to: string, opts?: { replace?: boolean; state?: unknown }): void;
    }
    history.replaceState(null, '', s.start ?? '/repro?q=1');
    scrollTo(0, s.startScroll ?? 0);
    const historyLengthBefore = history.length;
    const nav =
      s.kind === 'navigation-api'
        ? under.createNavigationApiNavigator()
        : under.createHistoryNavigator();
    nav.navigate(s.target, {
      replace: s.replace ?? false,
      ...(s.state === undefined ? {} : { state: s.state }),
    });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const here = nav.getLocation();
    const el =
      document.getElementById(s.observe) ?? document.querySelector(`[name="${s.observe}"]`);
    return {
      hash: location.hash,
      historyLength: history.length,
      historyLengthBefore,
      pathname: location.pathname,
      routerHash: here.hash,
      routerPathname: here.pathname,
      routerSearch: here.search,
      scrollY,
      search: location.search,
      state: here.state,
      targetTop: el === null ? null : el.getBoundingClientRect().top,
    };
  }, scenario);
}

/** The element's top edge sits in the viewport (native `scrollIntoView` start alignment). */
function expectTargetReached(o: Observation): void {
  expect(o.scrollY).toBeGreaterThan(0);
  expect(o.targetTop).not.toBeNull();
  expect(Math.abs(o.targetTop ?? Number.NaN)).toBeLessThan(2);
}

describe('createHistoryNavigator — fragment navigation in a real browser', () => {
  it('navigate("#target") on a scrollable page brings the target into the viewport', async () => {
    const o = await navigateIn({ observe: 'target', target: '#target' });
    expectTargetReached(o);
    expect(o.hash).toBe('#target');
  });

  it('push and replace of "#target" reach the target and keep pathname/search/history', async () => {
    const pushed = await navigateIn({ observe: 'target', state: { n: 1 }, target: '#target' });
    expectTargetReached(pushed);
    expect(pushed.pathname).toBe('/repro');
    expect(pushed.search).toBe('?q=1');
    expect(pushed.routerPathname).toBe('/repro');
    expect(pushed.routerSearch).toBe('?q=1');
    expect(pushed.routerHash).toBe('#target');
    expect(pushed.state).toEqual({ n: 1 });

    const replaced = await navigateIn({ observe: 'target', replace: true, target: '#target' });
    expectTargetReached(replaced);
    expect(replaced.pathname).toBe('/repro');
    expect(replaced.search).toBe('?q=1');
    // A push adds exactly one entry; a replace adds none.
    expect(pushed.historyLength).toBe(pushed.historyLengthBefore + 1);
    expect(replaced.historyLength).toBe(replaced.historyLengthBefore);
  });

  it('a full same-path fragment URL, push and replace, reaches the target', async () => {
    for (const replace of [false, true]) {
      const o = await navigateIn({ observe: 'target', replace, target: '/repro?q=1#target' });
      expectTargetReached(o);
      expect(o.pathname).toBe('/repro');
      expect(o.search).toBe('?q=1');
      expect(o.hash).toBe('#target');
    }
  });

  it('a percent-encoded fragment resolves to the decoded id, and a literal-percent id wins verbatim', async () => {
    const decoded = await navigateIn({ observe: 'über', target: '#%C3%BCber' });
    expectTargetReached(decoded);
    const literal = await navigateIn({ observe: 'a%20b', replace: true, target: '#a%20b' });
    expectTargetReached(literal);
  });

  it('a legacy <a name> anchor is a fragment target too', async () => {
    const o = await navigateIn({ observe: 'legacy', target: '#legacy' });
    expectTargetReached(o);
  });

  it('a fragment on another path jumps to the target in the destination view', async () => {
    const o = await navigateIn({ observe: 'target', target: '/elsewhere#target' });
    expectTargetReached(o);
    expect(o.pathname).toBe('/elsewhere');
    expect(o.search).toBe('');
  });

  it('a same-document fragment with no matching element leaves the scroll position alone', async () => {
    const o = await navigateIn({ observe: 'target', startScroll: 400, target: '#nope' });
    expect(o.hash).toBe('#nope');
    expect(o.scrollY).toBe(400);
  });

  it('"#top" and an empty fragment return to the document start, as natively', async () => {
    const top = await navigateIn({ observe: 'target', startScroll: 400, target: '#top' });
    expect(top.scrollY).toBe(0);
    const empty = await navigateIn({ observe: 'target', startScroll: 400, target: '#' });
    expect(empty.scrollY).toBe(0);
  });

  it('a non-fragment push or replace still scrolls to the document start', async () => {
    const pushed = await navigateIn({ observe: 'target', startScroll: 500, target: '/next' });
    expect(pushed.pathname).toBe('/next');
    expect(pushed.scrollY).toBe(0);
    const replaced = await navigateIn({
      observe: 'target',
      replace: true,
      startScroll: 500,
      target: '/repro?q=2',
    });
    expect(replaced.scrollY).toBe(0);
  });

  it('back/forward traversal stays browser-owned: the saved position is restored', async () => {
    await navigateIn({ observe: 'target', startScroll: 300, target: '#target' });
    const restored = await page.evaluate(async () => {
      const popped = new Promise((r) => addEventListener('popstate', r, { once: true }));
      history.back();
      await popped;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return scrollY;
    });
    expect(restored).toBe(300);
  });

  it('the Navigation API navigator keeps the platform fragment behavior', async () => {
    const o = await navigateIn({ kind: 'navigation-api', observe: 'target', target: '#target' });
    expectTargetReached(o);
    expect(o.hash).toBe('#target');
  });
});

describe('history entry state in a real browser', () => {
  it.each(['createHistoryNavigator', 'createNavigationApiNavigator'] as const)(
    '%s keeps a clone of the state through a bound canonicalize and replace update',
    async (factory) => {
      const states = await page.evaluate(async (name) => {
        type Under = typeof import('./navigator.js') & typeof import('./url-codec.js');
        const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
        const nav = under[name]();
        const bound = under.bindUrlCodec(
          under.urlCodec<{ q: string }>({
            // `encode` drops the empty value, so `?q=` is not canonical.
            q: {
              key: 'q',
              // The codec only calls `safeParse`, so the page needs no zod.
              schema: {
                safeParse: (raw: string | null) => ({ success: true, data: raw ?? '' }),
              } as never,
              encode: (value) => value || null,
              samples: [''],
            },
          }),
          nav
        );
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        const state = { keep: [1] };
        nav.navigate('/repro?q=', { state });
        await frame();
        state.keep.push(2);
        const pushed = nav.getLocation().state;
        const navigated = bound.canonicalize();
        await frame();
        const canonical = nav.getLocation().state;
        bound.update({ q: 'x' }, { replace: true });
        await frame();
        return { pushed, navigated, canonical, updated: nav.getLocation().state };
      }, factory);
      expect(states).toEqual({
        pushed: { keep: [1] },
        navigated: true,
        canonical: { keep: [1] },
        updated: { keep: [1] },
      });
    }
  );
});

type Under = typeof import('./navigator.js') & typeof import('./url-codec.js');
const DOM_NAVIGATORS = ['createHistoryNavigator', 'createNavigationApiNavigator'] as const;

it.each(DOM_NAVIGATORS)(
  '%s throws for a state that cannot be cloned, and does not navigate',
  async (factory) => {
    const seen = await page.evaluate(async (name) => {
      const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
      const rejections: string[] = [];
      addEventListener('unhandledrejection', (event) => rejections.push(event.reason.name));
      const nav = under[name]();
      const before = { href: location.href, length: history.length };
      let thrown: string | null = null;
      try {
        nav.navigate('/next', { state: { onDone: () => {} } });
      } catch (error) {
        thrown = (error as Error).name;
      }
      await new Promise((r) => setTimeout(r, 50));
      const isUnchanged = location.href === before.href && history.length === before.length;
      return { isUnchanged, rejections, thrown };
    }, factory);
    expect(seen).toEqual({ isUnchanged: true, rejections: [], thrown: 'DataCloneError' });
  }
);

describe('a view that mounts after the navigation, in a real browser', () => {
  it.each(DOM_NAVIGATORS)(
    '%s restores back and forward positions once the promise a subscriber returned settles',
    async (factory) => {
      const positions = await page.evaluate(async (name) => {
        const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const main = document.createElement('main');
        document.body.replaceChildren(main);
        const mount = () => {
          main.innerHTML = '<div style="height:5000px"></div>';
        };
        mount();
        const nav = under[name]();
        let settled = 0;
        nav.subscribe(async () => {
          main.replaceChildren();
          await wait(150);
          mount();
          settled += 1;
        });
        const step = async (go: () => void) => {
          const before = settled;
          go();
          await wait(75);
          const early = scrollY;
          while (settled === before) await wait(10);
          await wait(75);
          return { early, late: scrollY };
        };
        scrollTo(0, 2000);
        await wait(50);
        const pushed = await step(() => nav.navigate('/item', { state: { n: 1 } }));
        scrollTo(0, 700);
        await wait(50);
        const back = await step(() => history.back());
        const forward = await step(() => history.forward());
        const { pathname, state } = nav.getLocation();
        return { back, forward, pathname, pushed, state };
      }, factory);
      expect(positions).toEqual({
        pushed: { early: 0, late: 0 },
        back: { early: 0, late: 2000 },
        forward: { early: 0, late: 700 },
        pathname: '/item',
        state: { n: 1 },
      });
    }
  );

  it.each(DOM_NAVIGATORS)(
    '%s scrolls to a fragment target the late view mounts',
    async (factory) => {
      const top = await page.evaluate(async (name) => {
        const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const nav = under[name]();
        nav.subscribe(async () => {
          document.body.replaceChildren();
          await wait(100);
          document.body.innerHTML =
            '<div style="height:3000px"></div><h2 id="late">Late</h2><div style="height:3000px"></div>';
        });
        nav.navigate('/item#late');
        await wait(250);
        return document.getElementById('late')!.getBoundingClientRect().top;
      }, factory);
      expect(Math.abs(top)).toBeLessThan(2);
    }
  );

  it.each(DOM_NAVIGATORS)(
    '%s does not restore a traversal that a later navigation superseded',
    async (factory) => {
      const result = await page.evaluate(async (name) => {
        const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const nav = under[name]();
        let delay = 0;
        nav.subscribe(() => (delay === 0 ? undefined : wait(delay)));
        scrollTo(0, 2000);
        await wait(50);
        nav.navigate('/item');
        await wait(50);
        delay = 150;
        history.back();
        await wait(50);
        delay = 0;
        nav.navigate('/other');
        await wait(300);
        return { pathname: nav.getLocation().pathname, scrollY };
      }, factory);
      expect(result).toEqual({ pathname: '/other', scrollY: 0 });
    }
  );
});

describe('a view that fails to load, in a real browser', () => {
  it.each(DOM_NAVIGATORS)('%s ends the wait and leaves the rejection reported', async (factory) => {
    const result = await page.evaluate(async (name) => {
      const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const reported: string[] = [];
      addEventListener('unhandledrejection', (e) => {
        e.preventDefault();
        reported.push((e.reason as Error).message);
      });
      const nav = under[name]();
      scrollTo(0, 2000);
      await wait(50);
      nav.navigate('/item');
      await wait(50);
      nav.subscribe(async () => {
        await wait(20);
        throw new Error('chunk failed');
      });
      history.back();
      await wait(200);
      return { reported, scrollY };
    }, factory);
    expect(result).toEqual({ reported: ['chunk failed'], scrollY: 2000 });
  });
});

describe("navigate(to, { scroll: 'preserve' }) in a real browser", () => {
  it.each(DOM_NAVIGATORS)('%s leaves the viewport where it is', async (factory) => {
    const scrolls = await page.evaluate(async (name) => {
      const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const nav = under[name]();
      const after = async (to: string, opts: Parameters<typeof nav.navigate>[1]) => {
        scrollTo(0, 800);
        nav.navigate(to, opts);
        await wait(50);
        return [location.pathname + location.search + location.hash, scrollY];
      };
      return [
        await after('?q=2', { replace: true, scroll: 'preserve' }),
        await after('/next', { scroll: 'preserve' }),
        await after('#target', { scroll: 'preserve' }),
        await after('/other#target', { scroll: 'preserve' }),
        await after('?q=3', { replace: true }),
      ];
    }, factory);
    expect(scrolls).toEqual([
      ['/repro?q=2', 800],
      ['/next', 800],
      ['/next#target', 800],
      ['/other#target', 800],
      ['/other?q=3', 0],
    ]);
  });

  it.each(DOM_NAVIGATORS)(
    '%s: a bound replace update keeps the position, a push update starts at the top',
    async (factory) => {
      const scrolls = await page.evaluate(async (name) => {
        const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const bound = under.bindUrlCodec(
          under.urlCodec<{ q: string }>({
            q: {
              key: 'q',
              schema: {
                safeParse: (raw: string | null) => ({ success: true, data: raw ?? '' }),
              } as never,
              encode: (value) => value || null,
              samples: [''],
            },
          }),
          under[name]()
        );
        const after = async (...args: Parameters<typeof bound.update>) => {
          scrollTo(0, 800);
          bound.update(...args);
          await wait(50);
          return scrollY;
        };
        return {
          replace: await after({ q: 'a' }, { replace: true }),
          replaceAuto: await after({ q: 'b' }, { replace: true, scroll: 'auto' }),
          push: await after({ q: 'c' }),
          pushPreserve: await after({ q: 'd' }, { scroll: 'preserve' }),
        };
      }, factory);
      expect(scrolls).toEqual({ push: 0, pushPreserve: 800, replace: 800, replaceAuto: 0 });
    }
  );
});

/** Installs `codecFor(nav)`, a bound codec for `?q=` whose empty value is not canonical. */
async function installCodec(): Promise<void> {
  await page.evaluate(() => {
    const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
    const codec = under.urlCodec<{ q: string }>({
      q: {
        key: 'q',
        schema: {
          safeParse: (raw: string | null) => ({ success: true, data: raw ?? '' }),
        } as never,
        encode: (value) => value || null,
        samples: [''],
      },
    });
    Object.assign(globalThis, {
      codecFor: (nav: Parameters<Under['bindUrlCodec']>[1]) => under.bindUrlCodec(codec, nav),
    });
  });
}
type WithCodec = {
  codecFor(
    nav: import('./url-codec.js').UrlStateNavigator
  ): import('./url-codec.js').BoundUrlState<{
    q: string;
  }>;
};

describe('a replace of the current entry while its scroll is still due, in a real browser', () => {
  beforeEach(installCodec);

  // Going back to `from` (left at 2000) remounts it after 150ms; the listener ignores a change of
  // the query alone, as a router loop may, so only the first notification waits for the view.
  const goBack = (factory: (typeof DOM_NAVIGATORS)[number], from: string, during: string) =>
    page.evaluate(
      async ([name, start, action]) => {
        const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
        const { codecFor } = globalThis as unknown as WithCodec;
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const main = document.createElement('main');
        document.body.replaceChildren(main);
        const nav = under[name]();
        const bound = codecFor(nav);
        nav.navigate(start);
        const mount = () => {
          main.innerHTML = '<div style="height:5000px"></div>';
        };
        mount();
        let shown = nav.getLocation().pathname;
        nav.subscribe(() => {
          const { pathname } = nav.getLocation();
          if (pathname === shown) return undefined;
          shown = pathname;
          main.replaceChildren();
          return wait(150).then(mount);
        });
        if (action === 'canonicalize') nav.subscribe(() => void bound.canonicalize());
        await wait(50);
        scrollTo(0, 2000);
        await wait(50);
        nav.navigate('/item');
        await wait(250);
        scrollTo(0, 700);
        await wait(50);
        history.back();
        await wait(75);
        if (action === 'update') bound.update({ q: 'b' }, { replace: true });
        if (action === 'redirect') nav.navigate('/login', { replace: true });
        await wait(300);
        const { pathname, search } = nav.getLocation();
        return { scrollY, url: pathname + search };
      },
      [factory, from, during] as const
    );

  it.each(DOM_NAVIGATORS)('%s: a bound replace update keeps the restore', async (factory) => {
    expect(await goBack(factory, '/list?q=a', 'update')).toEqual({
      scrollY: 2000,
      url: '/list?q=b',
    });
  });

  it.each(DOM_NAVIGATORS)(
    '%s: canonicalize() in a subscriber keeps the restore',
    async (factory) => {
      expect(await goBack(factory, '/list?q=', 'canonicalize')).toEqual({
        scrollY: 2000,
        url: '/list',
      });
    }
  );

  it.each(DOM_NAVIGATORS)('%s: a redirect drops the restore', async (factory) => {
    expect(await goBack(factory, '/list?q=a', 'redirect')).toEqual({ scrollY: 0, url: '/login' });
  });

  it.each(DOM_NAVIGATORS)(
    '%s: canonicalize() keeps the scroll of the push it follows',
    async (factory) => {
      const result = await page.evaluate(async (name) => {
        const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
        const { codecFor } = globalThis as unknown as WithCodec;
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const nav = under[name]();
        const bound = codecFor(nav);
        nav.subscribe(() => void bound.canonicalize());
        const top = () =>
          Math.abs(Math.round(document.getElementById('target')!.getBoundingClientRect().top));
        scrollTo(0, 800);
        nav.navigate('/a?q=');
        await wait(75);
        const start = scrollY;
        nav.navigate('/b?q=#target');
        await wait(75);
        const fragment = top();
        const view = [...document.body.children];
        nav.subscribe(async () => {
          document.body.replaceChildren();
          await wait(100);
          document.body.replaceChildren(...view);
        });
        nav.navigate('/c?q=#target');
        await wait(250);
        return { fragment, lateFragment: top(), start, url: location.pathname + location.search };
      }, factory);
      expect(result).toEqual({ fragment: 0, lateFragment: 0, start: 0, url: '/c' });
    }
  );
});

describe('createHistoryNavigator beside code that calls history.pushState itself', () => {
  // `/a` left at 1000, `/b` at 2000; other code adds `/x`, scrolled to 50, without the navigator.
  const visit = (leave: 'back' | 'navigate', copyState: boolean) =>
    page.evaluate(
      async ([how, copy]) => {
        const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const nav = under.createHistoryNavigator();
        // Every view waits, so each position below is the navigator's own.
        const main = document.createElement('main');
        document.body.replaceChildren(main);
        const mount = () => {
          main.innerHTML = '<div style="height:5000px"></div>';
        };
        mount();
        let view = Promise.resolve();
        nav.subscribe(() => {
          main.replaceChildren();
          return (view = wait(50).then(mount));
        });
        const next = (type: string) =>
          new Promise((resolve) => addEventListener(type, resolve, { once: true }));
        const frames = () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        // Each step goes on once the view is mounted, the navigator has scrolled for it, and, after a
        // scroll of this test's own, the navigator has heard of it.
        const at = async (y: number, go: () => void, traverses = false) => {
          const popped = traverses ? next('popstate') : undefined;
          go();
          await popped;
          await view;
          await frames();
          if (y >= 0 && y !== scrollY) {
            const scrolled = next('scroll');
            scrollTo(0, y);
            await scrolled;
          }
          return scrollY;
        };
        await at(1000, () => nav.navigate('/a'));
        await at(2000, () => nav.navigate('/b'));
        await at(0, () => nav.navigate('/c'));
        await at(-1, () => history.back(), true);
        await at(50, () => history.pushState(copy ? history.state : null, '', '/x'));
        if (how === 'navigate') {
          await at(0, () => nav.navigate('/d'));
          const x = await at(-1, () => history.back(), true);
          return { x, b: await at(-1, () => history.back(), true) };
        }
        const a = await at(-1, () => history.go(-2), true);
        return { a, b: await at(-1, () => history.forward(), true) };
      },
      [leave, copyState] as const
    );

  it.each([false, true])(
    "keeps the foreign entry's position apart when navigating on (copied state: %s)",
    async (copyState) => {
      // `/b`'s position went unseen when it was left, so its last known one must not be the foreign's.
      const { b, x } = await visit('navigate', copyState);
      expect(x).toBe(50);
      expect(b).not.toBe(50);
    }
  );

  it.each([false, true])(
    "does not record the foreign entry's position on a traversal (copied state: %s)",
    async (copyState) => {
      const { a, b } = await visit('back', copyState);
      expect(a).toBe(1000);
      expect(b).not.toBe(50);
    }
  );
});

describe('focus across a navigation, in a real browser', () => {
  it.each(DOM_NAVIGATORS)(
    '%s leaves the focused field alone on push, replace and traversal',
    async (factory) => {
      const focused = await page.evaluate(async (name) => {
        const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const input = document.createElement('input');
        input.id = 'filter';
        document.body.prepend(input);
        const nav = under[name]();
        const after = async (go: () => void) => {
          input.focus();
          go();
          await wait(75);
          return [location.pathname + location.search, document.activeElement?.id];
        };
        return [
          await after(() => nav.navigate('/next')),
          await after(() => nav.navigate('?q=a', { replace: true })),
          await after(() => nav.navigate('?q=b', { replace: true, scroll: 'preserve' })),
          await after(() => history.back()),
          await after(() => history.forward()),
        ];
      }, factory);
      expect(focused).toEqual([
        ['/next', 'filter'],
        ['/next?q=a', 'filter'],
        ['/next?q=b', 'filter'],
        ['/repro', 'filter'],
        ['/next?q=b', 'filter'],
      ]);
    }
  );
});

/** The part of the bundled router these tests drive. */
interface RouterUnderTest {
  bindUrlCodec: typeof import('./url-codec.js').bindUrlCodec;
  createHistoryNavigator: typeof import('./navigator.js').createHistoryNavigator;
  createNavigationApiNavigator: typeof import('./navigator.js').createNavigationApiNavigator;
  urlCodec: typeof import('./url-codec.js').urlCodec;
}

describe('bindUrlCodec on a path that starts with two slashes, in a real browser', () => {
  it.each(['createHistoryNavigator', 'createNavigationApiNavigator'] as const)(
    '%s: update() changes the query and keeps the path',
    async (create) => {
      await page.goto(`${origin}//x?page=3`, { timeout: scaled(30_000) });
      await page.waitForFunction(() => 'routerUnderTest' in globalThis);
      const location = await page.evaluate(async (create) => {
        const under = (globalThis as unknown as { routerUnderTest: RouterUnderTest })
          .routerUnderTest;
        const codec = under.urlCodec({
          page: {
            key: 'page',
            schema: { safeParse: (data: unknown) => ({ success: true, data }) } as never,
            encode: (value: string) => value,
            samples: ['1'],
          },
        });
        under.bindUrlCodec(codec, under[create]()).update({ page: '4' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return { pathname: window.location.pathname, search: window.location.search };
      }, create);
      expect(location).toEqual({ pathname: '//x', search: '?page=4' });
    }
  );
});

// Both have the page's origin and are still no in-app target: the platform refuses them in
// `pushState`, after the current entry was rewritten, and `navigation.navigate()` loads them.
describe('a blob: URL or a URL with credentials on the page origin, in a real browser', () => {
  it.each(['createHistoryNavigator', 'createNavigationApiNavigator'] as const)(
    '%s throws and leaves history.state as it was',
    async (create) => {
      const result = await page.evaluate((create) => {
        const under = (globalThis as unknown as { routerUnderTest: RouterUnderTest })
          .routerUnderTest;
        const nav = under[create]();
        const state = () => JSON.stringify(window.history.state);
        const before = state();
        const targets = [
          URL.createObjectURL(new Blob(['<h1>blob</h1>'], { type: 'text/html' })),
          `${window.location.protocol}//u:p@${window.location.host}/x`,
        ];
        const thrown = targets.flatMap((target) =>
          [() => nav.navigate(target), () => nav.createHref(target)].map((call) => {
            try {
              call();
              return 'nothing';
            } catch (error) {
              return (error as Error).name;
            }
          })
        );
        return { thrown, isUnchanged: state() === before };
      }, create);
      expect(result).toEqual({ thrown: Array(4).fill('TypeError'), isUnchanged: true });
    }
  );
});

describe('createHistoryNavigator — a fragment naming an <a name> anchor, in a real browser', () => {
  it('moves focus to the anchor', async () => {
    const focused = await page.evaluate(async () => {
      const under = (globalThis as unknown as { routerUnderTest: RouterUnderTest }).routerUnderTest;
      under.createHistoryNavigator().navigate('#legacy');
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return document.activeElement?.getAttribute('name') ?? document.activeElement?.tagName;
    });
    expect(focused).toBe('legacy');
  });
});

const requested = process.env['STATEBLOOM_ENGINES']?.split(',').map((engine) => engine.trim());
const engines = Object.entries({ chromium, firefox, webkit }).filter(
  ([engine]) => requested?.includes(engine) ?? true
);

describe.each(engines)('createHistoryNavigator in %s', (_engine, type) => {
  let engineBrowser: Browser | undefined;
  let enginePage: Page;

  beforeAll(async () => {
    engineBrowser = await type.launch({ timeout: scaled(30_000) });
  }, scaled(60_000));
  afterAll(async () => {
    await engineBrowser?.close().catch(() => undefined);
  }, scaled(30_000));
  beforeEach(async () => {
    enginePage = await engineBrowser!.newPage({ viewport: { width: 800, height: 600 } });
    await enginePage.goto(`${origin}/repro?q=1#target`, { timeout: scaled(30_000) });
    await enginePage.waitForFunction(() => 'routerUnderTest' in globalThis, undefined, {
      timeout: scaled(30_000),
    });
  }, scaled(60_000));
  afterEach(async () => {
    await enginePage.close();
  }, scaled(30_000));

  it('navigate("") drops the fragment and starts at the top', async () => {
    const seen = await enginePage.evaluate(async () => {
      const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
      const nav = under.createHistoryNavigator();
      scrollTo(0, 900);
      nav.navigate('');
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return {
        focused: document.activeElement?.id,
        hash: nav.getLocation().hash,
        scrollY,
        url: location.pathname + location.search + location.hash,
      };
    });
    expect(seen).toEqual({ focused: '', hash: '', scrollY: 0, url: '/repro?q=1' });
  });

  it('leaves a tabindex only on a target that took focus, until it blurs', async () => {
    const seen = await enginePage.evaluate(async () => {
      const under = (globalThis as unknown as { routerUnderTest: Under }).routerUnderTest;
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="hid" hidden>Panel</div><div id="inert" inert>Inert</div>'
      );
      const nav = under.createHistoryNavigator();
      const after = async (id: string) => {
        nav.navigate(`#${id}`);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const target = document.getElementById(id)!;
        return [target.getAttribute('tabindex'), document.activeElement === target];
      };
      const hid = await after('hid');
      const inert = await after('inert');
      const target = await after('target');
      (document.activeElement as HTMLElement).blur();
      const blurred = document.getElementById('target')!.getAttribute('tabindex');
      return { blurred, hid, inert, target };
    });
    expect(seen).toEqual({
      blurred: null,
      hid: [null, false],
      inert: [null, false],
      target: ['-1', true],
    });
  });
});
