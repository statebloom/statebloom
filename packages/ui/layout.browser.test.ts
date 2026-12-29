// @vitest-environment node
//
// The layout and text classes of `layout.css`, in three engines and with scripts off: from the
// checked-in `styles.css`, and in an application's own Tailwind build with the import the README shows.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './src/timeout-scale.test.support.js';

const path = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const island = readFileSync(path('./styles.css'), 'utf8');

/** `layout.css` as the README tells an application with Tailwind to import it. */
function tailwindBuild(): string {
  const documented = /^@import '@statebloom\/ui\/layout\.css'.*$/m.exec(
    readFileSync(path('./README.md'), 'utf8')
  )?.[0];
  if (documented === undefined) throw new Error('the README shows no import of layout.css');
  const project = mkdtempSync(join(tmpdir(), 'statebloom-ui-layout-'));
  try {
    for (const [target, link] of [
      ['.', 'node_modules/@statebloom/ui'],
      ['../../node_modules/tailwindcss', 'node_modules/tailwindcss'],
    ] as const) {
      mkdirSync(dirname(join(project, link)), { recursive: true });
      symlinkSync(path(target), join(project, link), 'junction');
    }
    writeFileSync(
      join(project, 'app.css'),
      [
        "@import 'tailwindcss' source(none);",
        "@import '@statebloom/ui/tokens.css';",
        documented,
        "@source inline('gap-1 p-0 max-w-none text-xs font-normal hidden');",
      ].join('\n')
    );
    const built = spawnSync(path('./node_modules/.bin/tailwindcss'), ['-i', 'app.css', '-o', '-'], {
      cwd: project,
      encoding: 'utf8',
    });
    if (built.status !== 0) throw new Error(built.stderr);
    return built.stdout;
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}

/** All seven, with content that fits one line at 1,280 px. */
const SEVEN = `
<main class="sb-page">
  <h2 class="sb-heading" data-size="lg">Second level</h2>
  <h4 class="sb-heading" data-size="lg">Fourth level</h4>
  <p class="sb-text">Body text</p>
  <hr class="sb-divider">
  <ul class="sb-cluster"><li>One</li><li>Two</li><li>Three</li></ul>
  <div class="sb-stack"><p>Above</p><p>Below</p></div>
  <div class="sb-grid"><section>Cell one</section><section>Cell two</section><section>Cell three</section></div>
</main>`;

const WORD = 'Rindfleischetikettierungsueberwachungsaufgabenuebertragungsgesetz';
const LONG = `
<main class="sb-page">
  <p>${WORD}</p>
  <h2 class="sb-heading" data-size="lg">A ${WORD}</h2>
  <p class="sb-text">${WORD}</p>
  <hr class="sb-divider">
  <div class="sb-cluster"><span>Short</span><span>${WORD}</span><h3>${WORD}</h3></div>
  <div class="sb-stack"><p>${WORD}</p><div class="sb-cluster"><span class="sb-text">${WORD}</span></div></div>
  <div class="sb-grid"><section>${WORD}</section><section><h3 class="sb-heading">${WORD}</h3></section></div>
</main>`;

/** WCAG 1.4.12 and 200% text, over the styles of the page. */
const TEXT_SPACING = `*, *::before, *::after {
  line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
  p { margin-block-end: 2em !important; }`;
const ZOOM = 'html { font-size: 200%; }';

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

let tailwind: string;
let server: PolicyPage;

beforeAll(async () => {
  tailwind = tailwindBuild();
  server = await servePolicyPage({});
}, scaled(60_000));

afterAll(() => server?.close());

describe.each(engines)('layout classes in %s', (engine, type) => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));

  afterAll(() => browser?.close());

  async function open(
    body: string,
    css: readonly string[] = [island],
    width = 1280
  ): Promise<Page> {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width, height: 800 },
    });
    const page = await context.newPage();
    await page.goto(
      server.add(
        `<!doctype html><html lang="en" data-theme="light"><head><title>layout</title></head><body>${body}</body></html>`,
        css
      )
    );
    return page;
  }

  const styles = (page: Page, selector: string, names: readonly string[]): Promise<string[]> =>
    page.$$eval(
      selector,
      (elements, properties) =>
        elements.map((element) =>
          properties.map((name) => getComputedStyle(element).getPropertyValue(name)).join(' ')
        ),
      names
    );

  const boxes = (page: Page, selector: string): Promise<DOMRect[]> =>
    page.$$eval(selector, (elements) =>
      elements.map((element) => element.getBoundingClientRect().toJSON() as DOMRect)
    );

  it('lays out a page that has only styles.css', async () => {
    const fonts = ':root { --sb-font-body: serif; --sb-font-heading: monospace; }';
    const page = await open(SEVEN, [island, fonts]);
    const [main] = await boxes(page, 'main');
    expect([main!.width, main!.x]).toEqual([768, 256]);
    expect(await styles(page, 'main', ['font-family'])).toEqual(['serif']);
    expect(await styles(page, 'h2', ['font-family', 'font-weight'])).toEqual(['monospace 600']);

    const [above, below] = await boxes(page, '.sb-stack > p');
    expect(below!.top - above!.bottom, 'the gap alone, no paragraph margins').toBeCloseTo(16, 1);
    const [one, two] = await boxes(page, 'li');
    expect(two!.top).toBe(one!.top);
    const [first, second] = await boxes(page, 'section');
    expect(second!.top).toBe(first!.top);
    expect(second!.left - first!.right).toBeCloseTo(20, 1);
    const [divider] = await boxes(page, 'hr');
    expect([divider!.width, divider!.height]).toEqual([736, 1]);
    await page.context().close();
  });

  it('takes data-gap and data-size, and an unknown value gives the default', async () => {
    const sized = ['sb-text', 'sb-heading'];
    const page = await open(
      ['sb-stack', 'sb-cluster', 'sb-grid', ...sized]
        .flatMap((name) => {
          const attribute = sized.includes(name) ? 'data-size' : 'data-gap';
          return ['sm', 'md', 'lg', 'huge'].map(
            (value) => `<div class="${name}" ${attribute}="${value}">x</div>`
          );
        })
        .join('')
    );
    const gaps = (name: string) => styles(page, `.${name}`, ['row-gap']);
    expect(await gaps('sb-stack')).toEqual(['8px', '16px', '24px', '16px']);
    expect(await gaps('sb-cluster')).toEqual(['8px', '12px', '16px', '12px']);
    expect(await gaps('sb-grid')).toEqual(['12px', '20px', '32px', '20px']);
    expect(await styles(page, '.sb-text', ['font-size'])).toEqual(['14px', '16px', '18px', '16px']);
    expect(await styles(page, '.sb-heading', ['font-size'])).toEqual([
      '18px',
      '20px',
      '24px',
      '20px',
    ]);
    await page.close();
    const compact = await open('<div data-density="compact"><div class="sb-stack">x</div></div>');
    expect(await styles(compact, '.sb-stack', ['row-gap'])).toEqual(['12.8px']);
    await compact.context().close();
  });

  it('keeps hidden elements hidden and leaves a dialog its place', async () => {
    const page = await open(
      '<div class="sb-stack" hidden>a</div><div class="sb-cluster" hidden>b</div>' +
        '<div class="sb-grid" hidden>c</div>' +
        '<div class="sb-stack"><p>Text</p><dialog>Sure?</dialog></div>',
      [island, 'dialog { width: 200px; }']
    );
    expect(await styles(page, '[hidden]', ['display'])).toEqual(['none', 'none', 'none']);
    await page.$eval('dialog', (dialog) => (dialog as HTMLDialogElement).showModal());
    const [dialog] = await boxes(page, 'dialog');
    expect(dialog!.x + dialog!.width / 2).toBeCloseTo(640, 0);
    await page.context().close();
  });

  it('lets a utility on the same element win in a Tailwind build', async () => {
    const page = await open(
      '<main class="sb-page"><div class="sb-stack">plain</div></main>' +
        '<main class="sb-page p-0 max-w-none" id="own"><div class="sb-stack gap-1">tight</div>' +
        '<h2 class="sb-heading text-xs font-normal">Small</h2>' +
        '<div class="sb-cluster hidden">gone</div></main>',
      [tailwind]
    );
    expect(await styles(page, '.sb-stack', ['display', 'row-gap'])).toEqual([
      'flex 16px',
      'flex 4px',
    ]);
    expect(await styles(page, 'main', ['padding-top', 'max-width'])).toEqual([
      '24px 768px',
      '0px none',
    ]);
    expect(await styles(page, 'h2', ['font-size', 'font-weight'])).toEqual(['12px 400']);
    expect(await styles(page, '.sb-cluster', ['display'])).toEqual(['none']);
    await page.context().close();
  });

  it('holds 320px with larger and wider text and a word longer than the line', async () => {
    for (const extra of [[], [ZOOM], [TEXT_SPACING], [ZOOM, TEXT_SPACING]]) {
      const page = await open(LONG, [island, ...extra], 320);
      const wide = await page.$$eval('body *', (elements) =>
        elements
          .filter(
            (element) =>
              element.getBoundingClientRect().right > 320.5 ||
              element.scrollWidth > element.clientWidth + 1
          )
          .map((element) => `${element.tagName}.${element.className}`)
      );
      expect(wide, extra.join()).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await page.context().close();
    }
  });

  it('mirrors every position in a right-to-left page', async () => {
    const page = await open(SEVEN);
    const all = 'main, main *';
    const left = await boxes(page, all);
    await page.$eval('html', (html) => html.setAttribute('dir', 'rtl'));
    const right = await boxes(page, all);
    expect(right.map((box) => [Math.round(box.x), Math.round(box.y)])).toEqual(
      left.map((box) => [Math.round(1280 - box.x - box.width), Math.round(box.y)])
    );
    await page.context().close();
  });

  it('sizes a heading by data-size and leaves its level', async () => {
    const page = await open(SEVEN);
    expect(await styles(page, 'h2, h4', ['font-size'])).toEqual(['24px', '24px']);
    const tree = await page.locator('main').ariaSnapshot();
    expect(tree).toContain('heading "Second level" [level=2]');
    expect(tree).toContain('heading "Fourth level" [level=4]');
    await page.context().close();
  });

  // WebKit has no forced colors.
  it.skipIf(engine === 'webkit')('keeps the divider in forced colors', async () => {
    const page = await open(SEVEN);
    await page.emulateMedia({ forcedColors: 'active' });
    const [box] = await boxes(page, 'hr');
    const clip = { x: box!.x, y: box!.y - 4, width: box!.width, height: 9 };
    const drawn = await page.screenshot({ clip });
    await page.$eval('hr', (hr) => ((hr as HTMLElement).style.visibility = 'hidden'));
    expect(drawn.equals(await page.screenshot({ clip }))).toBe(false);
    await page.context().close();
  });
});
