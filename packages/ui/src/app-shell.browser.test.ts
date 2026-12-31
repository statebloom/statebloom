// @vitest-environment node
//
// `<sb-app-shell>` with `<sb-side-nav>` in three engines and both directions, on served pages under the
// page policy: before and without scripts, across a change of width, with the keyboard, with large and
// spaced text, with full page loads and with `createHistoryNavigator`.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContextOptions,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PAGE_POLICY } from '@statebloom/view/content-security-policy';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

vi.setConfig({ testTimeout: scaled(60_000) });

const here = dirname(fileURLToPath(import.meta.url));
const WIDE = { height: 700, width: 1280 };
const NARROW = { height: 568, width: 320 };
const TOGGLE = '[data-app-shell-toggle]';

// The page's own links are handled by the router on the pages under /app.
const entry = `
import { defineAppShell } from ${JSON.stringify(resolve(here, 'app-shell.ts'))};
import { defineSideNav } from ${JSON.stringify(resolve(here, 'side-nav.ts'))};
import { createHistoryNavigator, createRouteTransition, shouldHandleLinkClick } from ${JSON.stringify(resolve(here, '../../router/dist/index.js'))};
const nav = document.querySelector('nav');
window.nav = nav;
if (location.pathname.startsWith('/app')) {
  const main = document.querySelector('main');
  const navigator = createHistoryNavigator();
  const transition = createRouteTransition({ getContainer: () => main });
  const show = () => {
    const at = navigator.getLocation();
    for (const link of nav.querySelectorAll('a')) {
      if (link.pathname === at.pathname) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    main.querySelector('h1').textContent = at.pathname;
    transition.apply(at, { title: at.pathname });
  };
  show();
  navigator.subscribe(show);
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a');
    if (!link || !shouldHandleLinkClick(event, { sameOrigin: link.origin === location.origin })) return;
    event.preventDefault();
    navigator.navigate(link.pathname);
  });
}
defineSideNav();
defineAppShell();
window.ready = true;
`;

interface PageOptions {
  readonly attributes?: string;
  readonly current?: string;
  readonly long?: boolean;
  readonly prefix?: string;
  readonly scripts?: boolean;
}

/** A page as a server writes it. */
function pageOf({
  attributes = '',
  current = '/',
  long = false,
  prefix = '',
  scripts = true,
}: PageOptions = {}): string {
  const link = (path: string, text: string): string =>
    `<li><a href="${prefix}${path}"${path === current ? ' aria-current="page"' : ''}>${text}</a></li>`;
  const more = Array.from({ length: long ? 40 : 0 }, (_, n) => link(`/more-${n}`, `Page ${n}`));
  return `<!doctype html><html lang="en" ${attributes}><meta charset="utf-8"><title>${current}</title>
<meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/pre-upgrade.css">
<link rel="stylesheet" href="/page.css">
<a id="skip" href="#main">Skip to content</a>
<sb-app-shell>
<header><a id="home" href="${prefix}/">Acme</a><button id="account">Account</button></header>
<nav aria-label="Main"><sb-side-nav><ul>
${link('/', 'Home')}
<li><details><summary>Reports</summary><ul>${link('/sales', 'Sales')}${link('/costs', 'Costs')}</ul></details></li>
${more.join('')}
${link('/settings', 'Notification settings')}
</ul></sb-side-nav></nav>
<main id="main" tabindex="-1"><h1>${current}</h1><p>Text of the page.</p><button id="inside">Inside</button></main>
</sb-app-shell>
${scripts ? '<script type="module" src="/bundle.js"></script>' : ''}`;
}

const pageCss = `
body { margin: 0; background: var(--sb-app-bg); color: var(--sb-app-fg); }
.large { font-size: 200%; }
.large * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
.large p { margin-bottom: 2em !important; }
.grey { filter: grayscale(1); }
`;

let server: PolicyPage;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-app-shell-'));
  let code: string;
  try {
    const input = join(dir, 'entry.js');
    writeFileSync(input, entry);
    const result = await build({
      build: { minify: false, rollupOptions: { input }, target: 'esnext', write: false },
      configFile: false,
      envFile: false,
      logLevel: 'silent',
      root: here,
    });
    const chunk = [result]
      .flat()
      .flatMap((r) => ('output' in r ? r.output : []))
      .find((o) => o.type === 'chunk' && o.isEntry);
    if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
    code = chunk.code;
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
  const files: Record<string, string | Uint8Array> = {
    '/bundle.js': code,
    '/page.css': pageCss,
    '/styles.css': readFileSync(resolve(here, '../styles.css')),
    '/pre-upgrade.css': readFileSync(resolve(here, '../pre-upgrade.css')),
    '/pictures': pageOf({ current: '/pictures' }),
  };
  for (const dir of ['ltr', 'rtl']) {
    const attributes = `dir="${dir}"`;
    files[`/${dir}/static`] = pageOf({ attributes, scripts: false });
    files[`/${dir}/long`] = pageOf({ attributes, long: true });
    files[`/${dir}/large`] = pageOf({ attributes: `${attributes} class="large"`, long: true });
    for (const current of ['/', '/sales', '/costs', '/settings']) {
      files[`/${dir}${current}`] = pageOf({ attributes, current, prefix: `/${dir}` });
      // One document for every route, as an application's server answers.
      files[`/app/${dir}${current}`] = pageOf({ attributes, current: '', prefix: `/app/${dir}` });
    }
  }
  server = await servePolicyPage(files, {
    // Playwright takes a screenshot with a style of its own in the page.
    policy: (path) => (path === '/pictures' ? undefined : PAGE_POLICY),
  });
}, scaled(60_000));

afterAll(async () => {
  await server?.close();
});

/** Two frames: every resize observer has run, and what it changed is laid out. */
const settled = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  );

async function resize(page: Page, size: { height: number; width: number }): Promise<void> {
  await page.setViewportSize(size);
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(size.width);
  await settled(page);
}

/** What the page shows of the shell. Distances are from the inline start. */
const look = (page: Page) =>
  page.evaluate((toggle) => {
    const rtl = document.documentElement.dir === 'rtl';
    const box = (selector: string) => {
      const el = document.querySelector(selector);
      if (el === null || el.getClientRects().length === 0) return null;
      const rect = el.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      return {
        bottom: Math.round(rect.bottom),
        end: Math.round(rtl ? width - rect.left : rect.right),
        start: Math.round(rtl ? width - rect.right : rect.left),
        top: Math.round(rect.top),
      };
    };
    const active = document.activeElement!;
    return {
      expanded: document.querySelector(toggle)?.getAttribute('aria-expanded') ?? null,
      focus: active.matches(toggle) ? 'toggle' : active.id || active.textContent!.trim(),
      header: box('header'),
      main: box('main'),
      nav: box('nav'),
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      toggle: box(toggle),
    };
  }, TOGGLE);

describe.each<[string, BrowserType]>([
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
])('%s', (engine, type) => {
  // Safari's Tab reaches links only with Option, unless a setting of the system says otherwise.
  const TAB = engine === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  let browser: Browser;

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(async () => {
    await browser?.close();
  });

  async function open(path: string, options: BrowserContextOptions = {}): Promise<Page> {
    const context = await browser.newContext({ viewport: WIDE, ...options });
    const page = await context.newPage();
    await page.goto(server.url + path.slice(1));
    await expect.poll(() => page.evaluate('window.ready === true').catch(() => false)).toBe(true);
    await settled(page);
    return page;
  }

  const expanded = (page: Page) => expect.poll(async () => (await look(page)).expanded);

  /** Press Enter on the menu button. */
  async function openPanel(page: Page): Promise<void> {
    await page.locator(TOGGLE).focus();
    await page.keyboard.press('Enter');
    await expanded(page).toBe('true');
  }

  describe.each(['ltr', 'rtl'])('%s', (dir) => {
    it.each([WIDE, NARROW])('reads in order without scripts at $width px', async (viewport) => {
      const context = await browser.newContext({ javaScriptEnabled: false, viewport });
      const page = await context.newPage();
      await page.goto(`${server.url}${dir}/sales`);
      const tops: number[] = [];
      for (const part of ['header', 'nav', 'main']) {
        const box = (await page.locator(part).boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(tops.at(-1) ?? 0);
        tops.push(box.y + box.height);
      }
      expect(await page.getByRole('main').count()).toBe(1);
      expect(await page.getByRole('navigation', { name: 'Main' }).count()).toBe(1);
      await page.getByText('Reports').click();
      expect(await page.locator('nav a:visible').count()).toBe(4);
      await context.close();
    });

    it('has the column at the same width before and after it is defined', async () => {
      const context = await browser.newContext({ viewport: WIDE });
      const before = await context.newPage();
      const after = await open(`/${dir}/`);
      await before.goto(`${server.url}${dir}/static`);
      for (const width of [1280, 768, 767]) {
        await resize(before, { height: 700, width });
        // From the wide side, where the shell changes at the breakpoint itself.
        await resize(after, { height: 700, width });
        const [early, late] = [await look(before), await look(after)];
        const column = width >= 768;
        expect(early.main!.start > 0, `before, ${width}`).toBe(column);
        expect(late.toggle === null, `after, ${width}`).toBe(column);
        expect(early.sideways).toBe(0);
        expect(late.sideways).toBe(0);
        if (!column) {
          expect(early.nav!.bottom).toBeLessThanOrEqual(early.main!.top);
          continue;
        }
        for (const part of ['header', 'main', 'nav'] as const) {
          for (const side of ['start', 'end', 'top'] as const) {
            const shift = Math.abs(early[part]![side] - late[part]![side]);
            expect(shift, `${part} ${side} at ${width}`).toBeLessThanOrEqual(1);
          }
        }
      }
      await context.close();
      await after.context().close();
    });

    it('keeps the <nav> and the focus across a change of width', async () => {
      const page = await open(`/${dir}/`);
      const same = () => page.evaluate('document.querySelector("nav") === window.nav');
      const wide = await look(page);
      expect(wide).toMatchObject({ toggle: null, nav: { start: 0, end: 240 }, sideways: 0 });
      expect(wide.main!.start).toBe(240);

      // The column goes while a link in it has the focus.
      await page.locator('nav a').last().focus();
      await resize(page, NARROW);
      const narrow = await look(page);
      expect(narrow).toMatchObject({ expanded: 'false', focus: 'toggle', nav: null, sideways: 0 });
      expect(await same()).toBe(true);

      // It comes back while a link in the open panel has the focus.
      await openPanel(page);
      await page.locator('nav a').last().focus();
      await resize(page, WIDE);
      expect(await look(page)).toMatchObject({
        focus: 'Notification settings',
        nav: wide.nav,
        toggle: null,
      });
      expect(await same()).toBe(true);
      expect(
        await page.evaluate(() => document.querySelector('nav')!.hasAttribute('popover'))
      ).toBe(false);

      // And while the button has it, which is gone then.
      await resize(page, NARROW);
      await page.locator(TOGGLE).focus();
      await resize(page, WIDE);
      expect(await page.evaluate(() => document.activeElement!.localName)).toBe('nav');
      await page.keyboard.press(TAB);
      expect((await look(page)).focus).toBe('Home');

      // Focus elsewhere stays there.
      await page.locator('#inside').focus();
      await resize(page, NARROW);
      expect((await look(page)).focus).toBe('inside');
      await page.context().close();
    });

    it('opens a panel at the inline start, below the button, and closes it on Escape', async () => {
      const page = await open(`/${dir}/`, { viewport: NARROW });
      expect(await page.getByRole('button', { exact: true, name: 'Menu' }).count()).toBe(1);
      await openPanel(page);
      const shown = await look(page);
      expect(shown.focus).toBe('toggle');
      expect(shown.nav).toMatchObject({ bottom: 568, end: 272, start: 0 });
      expect(shown.nav!.top).toBeGreaterThanOrEqual(shown.toggle!.bottom);
      // Nothing slides: it is in its place from the first frame.
      await settled(page);
      expect((await look(page)).nav).toEqual(shown.nav);

      await page.keyboard.press(TAB);
      expect((await look(page)).focus).toBe('Home');
      await page.keyboard.press('Escape');
      await expect
        .poll(() => look(page))
        .toMatchObject({ expanded: 'false', focus: 'toggle', nav: null });

      // Escape with the focus still on the button.
      await openPanel(page);
      await page.keyboard.press('Escape');
      await expanded(page).toBe('false');
      expect(await look(page)).toMatchObject({ focus: 'toggle', nav: null });
      await page.context().close();
    });

    it('closes the panel when Tab leaves it', async () => {
      const page = await open(`/${dir}/`, { viewport: NARROW });
      await openPanel(page);
      await page.locator('nav a').last().focus();
      await page.keyboard.press(TAB);
      const left = await look(page);
      expect(left.nav).toBeNull();
      expect(['Acme', 'home', 'inside']).toContain(left.focus);

      await openPanel(page);
      await page.keyboard.press(`Shift+${TAB}`);
      expect(await look(page)).toMatchObject({ focus: 'skip', nav: null });
      await page.context().close();
    });

    it('closes on a press outside and on a second press of the button', async () => {
      const page = await open(`/${dir}/`, { viewport: NARROW });
      await page.locator(TOGGLE).click();
      await expanded(page).toBe('true');
      await page.locator(TOGGLE).click();
      await expanded(page).toBe('false');
      expect((await look(page)).nav).toBeNull();
      await page.locator(TOGGLE).click();
      await expanded(page).toBe('true');
      await page.mouse.click(dir === 'rtl' ? 10 : 310, 400);
      await expanded(page).toBe('false');
      expect((await look(page)).nav).toBeNull();
      await page.context().close();
    });

    it('has one main, one navigation and a skip link in both forms', async () => {
      const page = await open(`/${dir}/`);
      for (const size of [WIDE, NARROW]) {
        await resize(page, size);
        if (size === NARROW) await openPanel(page);
        expect(await page.getByRole('main').count()).toBe(1);
        expect(await page.getByRole('navigation').count()).toBe(1);
        expect(await page.getByRole('navigation', { name: 'Main' }).count()).toBe(1);
        await page.locator('#skip').focus();
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await look(page)).focus).toBe('main');
        expect((await look(page)).nav === null).toBe(size === NARROW);
      }
      await page.context().close();
    });

    it('scrolls a long navigation with the keyboard', async () => {
      const page = await open(`/${dir}/long`, { viewport: NARROW });
      const lastInView = () =>
        page.evaluate(() => {
          const nav = document.querySelector('nav')!.getBoundingClientRect();
          const link = [...document.querySelectorAll('nav a')].at(-1)!;
          const box = link.getBoundingClientRect();
          return (
            document.activeElement === link &&
            box.top >= nav.top &&
            box.bottom <= Math.min(nav.bottom, window.innerHeight)
          );
        });
      const walk = async () => {
        await page.locator('nav a').first().focus();
        // The other 40 pages, the group and the last link.
        for (let press = 0; press < 42; press += 1) await page.keyboard.press(TAB);
      };
      await openPanel(page);
      await walk();
      await expect.poll(lastInView).toBe(true);
      await page.keyboard.press('Escape');
      await resize(page, WIDE);
      await walk();
      await expect.poll(lastInView).toBe(true);
      await page.context().close();
    });

    it('cuts nothing at 320 px with large, spaced text', async () => {
      const page = await open(`/${dir}/large`, { viewport: NARROW });
      await openPanel(page);
      await page.getByText('Reports').click();
      const { cut, sideways, toggle, nav } = {
        ...(await look(page)),
        cut: await page.evaluate(() =>
          [...document.querySelectorAll('sb-app-shell *')]
            .filter((el) => el.getClientRects().length > 0 && el.clientWidth > 0)
            .filter((el) => !el.closest('[data-app-shell-toggle]'))
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.outerHTML.slice(0, 80))
        ),
      };
      expect(cut).toEqual([]);
      expect(sideways).toBe(0);
      expect(nav!.end).toBeLessThanOrEqual(320);
      expect(nav!.top).toBeGreaterThanOrEqual(toggle!.bottom);
      // The same text on a wide screen has no room for the column.
      await page.keyboard.press('Escape');
      await resize(page, WIDE);
      expect((await look(page)).toggle).not.toBeNull();
      await page.context().close();
    });

    it('follows links between full pages', async () => {
      const page = await open(`/${dir}/`, { viewport: NARROW });
      await page.locator(TOGGLE).click();
      await page.getByText('Reports').click();
      expect((await look(page)).nav).not.toBeNull();
      await page.getByRole('link', { name: 'Sales' }).click();
      await page.waitForURL(`**/${dir}/sales`);
      await expect.poll(() => page.evaluate('window.ready === true')).toBe(true);
      expect(await look(page)).toMatchObject({ expanded: 'false', nav: null });
      await openPanel(page);
      // Its group is open, and it is the one marked link.
      expect(await page.locator('a[data-current]').allTextContents()).toEqual(['Sales']);
      expect(await page.getByRole('link', { name: 'Sales' }).isVisible()).toBe(true);
      await page.context().close();
    });

    it('follows the route of createHistoryNavigator', async () => {
      const page = await open(`/app/${dir}/costs`, { viewport: NARROW });
      const marked = () => page.locator('a[data-current]').allTextContents();
      expect(await marked()).toEqual(['Costs']);
      await page.evaluate('window.stays = true');
      await openPanel(page);
      await page.getByRole('link', { name: 'Notification settings' }).press('Enter');
      await expanded(page).toBe('false');
      expect(await page.evaluate('window.stays')).toBe(true);
      expect(new URL(page.url()).pathname).toBe(`/app/${dir}/settings`);
      await expect.poll(marked).toEqual(['Notification settings']);
      // The router moves the focus to the new heading.
      expect((await look(page)).focus).toBe(`/app/${dir}/settings`);
      await page.goBack();
      await expect.poll(marked).toEqual(['Costs']);
      await page.context().close();
    });
  });

  it('stays open for a link that opens elsewhere', async () => {
    const page = await open('/ltr/', { viewport: NARROW });
    await openPanel(page);
    await page.evaluate(() => {
      const link = document.querySelector<HTMLAnchorElement>('nav a')!;
      link.addEventListener('click', (event) => event.preventDefault());
    });
    await page
      .locator('nav a')
      .first()
      .click({ modifiers: ['ControlOrMeta'] });
    await settled(page);
    expect((await look(page)).nav).not.toBeNull();
    await page.locator('nav a').first().click();
    await expanded(page).toBe('false');
    await page.context().close();
  });

  it('keeps the panel under the button while the page scrolls', async () => {
    const page = await open('/ltr/', { viewport: NARROW });
    await page.evaluate(() => (document.querySelector('main')!.style.minHeight = '2000px'));
    await page.evaluate(() => window.scrollTo(0, 20));
    await openPanel(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect
      .poll(async () => {
        const { nav, toggle } = await look(page);
        return nav!.top >= toggle!.bottom;
      })
      .toBe(true);
    await page.context().close();
  });

  it('opens a part of the page without the Popover API', async () => {
    const context = await browser.newContext({ viewport: NARROW });
    const page = await context.newPage();
    await page.addInitScript(() => {
      for (const name of ['popover', 'showPopover', 'hidePopover', 'togglePopover']) {
        Reflect.deleteProperty(HTMLElement.prototype, name);
      }
    });
    await page.goto(`${server.url}ltr/`);
    await expect.poll(() => page.evaluate('window.ready === true')).toBe(true);
    expect((await look(page)).nav).toBeNull();
    await openPanel(page);
    const { header, main, nav } = await look(page);
    expect(nav!.top).toBeGreaterThanOrEqual(header!.bottom);
    expect(nav!.bottom).toBeLessThanOrEqual(main!.top);
    await page.locator('nav a').first().focus();
    await page.keyboard.press('Escape');
    await expanded(page).toBe('false');
    expect(await look(page)).toMatchObject({ focus: 'toggle', nav: null });
    await openPanel(page);
    await page.locator('#inside').focus();
    await expanded(page).toBe('false');
    expect((await look(page)).nav).toBeNull();
    await context.close();
  });

  it.each(['none', 'active'] as const)(
    'marks the current page by more than colour (forced colors: %s)',
    async (forcedColors) => {
      const page = await open('/pictures', { forcedColors });
      await page.evaluate(() => {
        document.documentElement.classList.add('grey');
        const [first, second] = document.querySelectorAll('nav > sb-side-nav > ul > li > a');
        second!.textContent = first!.textContent;
        first!.setAttribute('aria-current', 'page');
      });
      // The element marks the link from a MutationObserver, which has run when the call above
      // returns. No poll: its short deadline is not enough for the first locator of a page on a busy
      // machine.
      expect(await page.locator('a[data-current]').count()).toBe(1);
      const marks = await page.evaluate(() =>
        [...document.querySelectorAll('nav > sb-side-nav > ul > li > a')].map((link) => {
          const { borderInlineStartWidth, fontWeight } = getComputedStyle(link);
          return [borderInlineStartWidth, fontWeight];
        })
      );
      expect(marks).toEqual([
        ['4px', '600'],
        ['0px', '400'],
      ]);
      const [current, other] = await Promise.all(
        [0, 1].map((index) =>
          page.locator('nav > sb-side-nav > ul > li > a').nth(index).screenshot()
        )
      );
      expect(current!.equals(other!)).toBe(false);
      await page.context().close();
    }
  );
});
