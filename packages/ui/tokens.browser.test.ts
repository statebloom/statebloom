// @vitest-environment node
//
// Which theme tokens.css applies, observed in Chromium with the OS preferences emulated: media
// queries, the cascade between the theme blocks and var() substitution need a real engine. The page
// loads tokens.css and variants.css as Tailwind compiles them, with one `dark:` utility.
import { readFileSync } from 'node:fs';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileTailwind } from '../../scripts/statebloom-guards/design-tokens.mjs';
import { servePolicyPage, type PolicyPage } from '../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './src/timeout-scale.test.support.js';

const read = (file: string): string => readFileSync(new URL(file, import.meta.url), 'utf8');

const PINNED = ['light', 'dark', 'high-contrast', 'dark-high-contrast'] as const;
// `dark:` on an arbitrary property, assembled from pieces: Tailwind's source detection reads this
// file when it builds styles.css, and a whole class name here would add a rule there.
const PROBE_CLASS = ['dark:[--probe', 'dark]'].join(':');

let browser: Browser | undefined;
let page: Page;
let css: string;
let server: PolicyPage;

beforeAll(async () => {
  css = await compileTailwind(
    [PROBE_CLASS, 'ring-focus', 'outline-focus', 'stroke-icon', 'backdrop:bg-overlay'],
    [read('./tokens.css'), read('./variants.css')]
  );
  server = await servePolicyPage({});
  browser = await chromium.launch();
  page = await browser.newPage();
}, scaled(60_000));

afterAll(async () => {
  await page?.close().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  await server?.close();
}, scaled(30_000));

/** Load the page with `<html data-theme>` set to `theme` (none when undefined) and `extraCss`. */
async function load(theme: string | undefined, extraCss = ''): Promise<void> {
  const attr = theme === undefined ? '' : ` data-theme="${theme}"`;
  const probes = PINNED.map((name) => `<div id="${name}" data-theme="${name}"></div>`).join('');
  await page.goto(
    server.add(
      `<!doctype html><html${attr}><head></head>` +
        `<body><div id="target" class="${PROBE_CLASS}"></div>${probes}` +
        '<button id="ring" class="ring-focus outline outline-focus"></button>' +
        '<svg id="icon" class="stroke-icon" stroke-width="2"><path d="M0 0h1"/></svg>' +
        '<dialog id="dialog" class="backdrop:bg-overlay"></dialog></body></html>',
      [css, extraCss]
    )
  );
}

const prop = (selector: string, name: string): Promise<string> =>
  page.$eval(
    selector,
    (el, property) => getComputedStyle(el).getPropertyValue(property).trim(),
    name
  );

/** The theme whose pinned `--sb-app-bg` and `--sb-accent-strong` `<html>` has. */
async function appliedTheme(): Promise<string | undefined> {
  const html = [await prop('html', '--sb-app-bg'), await prop('html', '--sb-accent-strong')];
  for (const name of PINNED) {
    const pinned = [
      await prop(`#${name}`, '--sb-app-bg'),
      await prop(`#${name}`, '--sb-accent-strong'),
    ];
    if (pinned.join() === html.join()) return name;
  }
  return undefined;
}

describe('tokens.css theme selection in Chromium', () => {
  it.each([
    ['light', 'no-preference', 'light'],
    ['dark', 'no-preference', 'dark'],
    ['light', 'more', 'high-contrast'],
    ['dark', 'more', 'dark-high-contrast'],
  ] as const)(
    'with no data-theme, OS %s and contrast %s apply %s',
    async (colorScheme, contrast, expected) => {
      await page.emulateMedia({ colorScheme, contrast });
      await load(undefined);
      expect(await appliedTheme()).toBe(expected);
      const scheme = expected.startsWith('dark') ? 'dark' : 'light';
      expect(await prop('html', 'color-scheme')).toBe(scheme);
    }
  );

  it.each(PINNED)(
    'an --sb-accent-strong override on :root moves the focus ring in %s',
    async (theme) => {
      await page.emulateMedia({ colorScheme: 'light', contrast: 'no-preference' });
      await load(theme);
      expect(await prop('html', '--sb-focus-ring')).toBe(await prop('html', '--sb-accent-strong'));
      await load(theme, ':root { --sb-accent-strong: rgb(255 0 0); }');
      expect(await prop('html', '--sb-focus-ring')).toBe('rgb(255 0 0)');
    }
  );

  it('moves the focus ring with an override when the OS picks dark-high-contrast', async () => {
    await page.emulateMedia({ colorScheme: 'dark', contrast: 'more' });
    await load(undefined, ':root { --sb-accent-strong: rgb(255 0 0); }');
    expect(await prop('html', '--sb-focus-ring')).toBe('rgb(255 0 0)');
  });
});

describe('focus-ring width, icon stroke and the modal scrim in Chromium', () => {
  it('draw from --sb-focus-ring-width and --sb-icon-stroke, and follow an override of them', async () => {
    await page.emulateMedia({ colorScheme: 'light', contrast: 'no-preference' });
    const geometry = () =>
      page.evaluate(() => {
        const ring = getComputedStyle(document.getElementById('ring') as Element);
        return {
          ring: ring.boxShadow,
          outline: ring.outlineWidth,
          stroke: getComputedStyle(document.getElementById('icon') as Element).strokeWidth,
        };
      });
    await load('light');
    const shipped = await geometry();
    expect(shipped.ring).toContain('0px 0px 0px 2px');
    expect(shipped.outline).toBe('2px');
    expect(shipped.stroke).toBe('2px');
    await load('light', ':root { --sb-focus-ring-width: 4px; --sb-icon-stroke: 1.5; }');
    const overridden = await geometry();
    expect(overridden.ring).toContain('0px 0px 0px 4px');
    expect(overridden.outline).toBe('4px');
    expect(overridden.stroke).toBe('1.5px');
  });

  it.each(PINNED)('the open modal backdrop is the %s --sb-overlay scrim', async (theme) => {
    await page.emulateMedia({ colorScheme: 'light', contrast: 'no-preference' });
    await load(theme);
    const [backdrop, overlay] = await page.evaluate(() => {
      const dialog = document.getElementById('dialog') as HTMLDialogElement;
      dialog.showModal();
      return [
        getComputedStyle(dialog, '::backdrop').backgroundColor,
        getComputedStyle(document.documentElement).getPropertyValue('--sb-overlay').trim(),
      ];
    });
    // Chromium serialises `rgb(0 0 0 / 0.7)` as `rgba(0, 0, 0, 0.7)`.
    const [r, g, b, a] = overlay.match(/[\d.]+/g) ?? [];
    expect(backdrop).toBe(`rgba(${r}, ${g}, ${b}, ${a})`);
  });
});

describe('density beside the Tailwind theme of a page, in Chromium', () => {
  /** What Tailwind writes for `@theme { --spacing: 0.3rem; --text-sm: 2rem }` in the page's own CSS. */
  const own = '@layer theme { :root { --spacing: 0.3rem; --text-sm: 2rem; } }';
  const read3 = (selector: string) =>
    Promise.all(['--spacing', '--text-sm', '--sb-control-md'].map((name) => prop(selector, name)));

  async function loadPage(sheets: readonly string[], density = ''): Promise<void> {
    await page.goto(
      server.add(
        `<!doctype html><html ${density}><head></head>` +
          '<body><div id="part" data-density="compact"></div></body></html>',
        sheets
      )
    );
  }

  const shipped = { 'tokens.css': read('./tokens.css'), 'styles.css': read('./styles.css') };
  const cases = Object.entries(shipped).flatMap(([name, sheet]) => [
    [name, 'first', [sheet, own]] as const,
    [name, 'second', [own, sheet]] as const,
  ]);

  it.each(cases)(
    '%s loaded %s leaves --spacing and --text-sm to the page',
    async (_n, _o, sheets) => {
      await loadPage(sheets);
      expect(await read3('html')).toEqual(['0.3rem', '2rem', 'calc(0.3rem * 10)']);
      expect(await read3('#part')).toEqual(['0.2rem', '2rem', 'calc(0.2rem * 10)']);
    }
  );

  it.each(cases)('%s loaded %s makes <html data-density> compact', async (_n, _o, sheets) => {
    await loadPage(sheets, 'data-density="compact"');
    expect(await read3('html')).toEqual(['0.2rem', '2rem', 'calc(0.2rem * 10)']);
    await loadPage(
      [...sheets, "[data-density='compact'] { --spacing: 0.24rem }"],
      'data-density="compact"'
    );
    expect(await read3('html')).toEqual(['0.24rem', '2rem', 'calc(0.24rem * 10)']);
  });

  it('would lose the page its --spacing if tokens.css set one on :root', async () => {
    await loadPage([own, `${shipped['tokens.css']} :where(:root) { --spacing: 0.25rem; }`]);
    expect((await read3('html'))[0]).toBe('0.25rem');
  });

  it('an override of a :root size holds inside a nested data-theme', async () => {
    await loadPage([shipped['tokens.css'], ':root { --sb-target-min: 32px; }']);
    await page.$eval('#part', (element) => element.setAttribute('data-theme', 'light'));
    expect(await prop('#part', '--sb-target-min')).toBe('32px');
  });
});

describe('a theme token that a page overrides, in Chromium', () => {
  const TOKEN = '--text-lg--line-height';
  const override = {
    layered: `@layer theme { :root { ${TOKEN}: 9; } }`,
    plain: `:root { ${TOKEN}: 9; }`,
  };
  /** What wins on <html> with `first` loaded before `second`. */
  async function winner(first: string, second: string): Promise<string> {
    await page.goto(server.add('<!doctype html><html><head></head></html>', [first, second]));
    return (await prop('html', TOKEN)) === '9' ? 'page' : 'package';
  }

  it.each(['layered', 'plain'] as const)(
    'styles.css leaves it to a %s rule of the page, in either load order',
    async (kind) => {
      const sheet = read('./styles.css');
      expect(sheet).toContain(`${TOKEN}:`);
      expect(await winner(sheet, override[kind])).toBe('page');
      expect(await winner(override[kind], sheet)).toBe('page');
    }
  );

  it('would keep it from the page with a rule outside @layer theme', async () => {
    const unlayered = `:root, :host { ${TOKEN}: 1; }`;
    expect(await winner(unlayered, override.layered)).toBe('package');
    expect(await winner(override.layered, unlayered)).toBe('package');
    expect(await winner(override.plain, unlayered)).toBe('package');
    expect(await winner(unlayered, override.plain)).toBe('page');
  });
});

describe('the dark: variant in Chromium', () => {
  it.each([
    ['dark', 'light', 'dark'],
    ['dark-high-contrast', 'light', 'dark'],
    ['light', 'dark', ''],
    ['high-contrast', 'dark', ''],
    ['system', 'dark', 'dark'],
    ['system', 'light', ''],
    [undefined, 'dark', 'dark'],
    [undefined, 'light', ''],
  ] as const)('data-theme=%s with OS %s gives "%s"', async (theme, colorScheme, expected) => {
    await page.emulateMedia({ colorScheme, contrast: 'no-preference' });
    await load(theme);
    expect(await prop('#target', '--probe')).toBe(expected);
  });
});
