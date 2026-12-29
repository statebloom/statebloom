// @vitest-environment node
//
// The CSS of `statebloom-theme` in three engines, after `styles.css` and after `tokens.css` in an
// application's own Tailwind build: every mode has the brand, however it is chosen, and paper is light.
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
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { servePolicyPage, type PolicyPage } from '../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './src/timeout-scale.test.support.js';
import { runThemeCli } from './theme/cli.mjs';
import { THEMES } from './theme/tokens.mjs';

const path = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

/** A font name that would end its declaration and the rule if it could. */
const FONT = `Brand"'; } </style>`;

/** Built from pieces: Tailwind reads this file when it builds styles.css, and would add the classes. */
const CLASSES = ['bg', 'text', 'rounded'].map(
  (kind, i) => `${kind}-${['accent-strong', 'accent-contrast', 'control'][i]}`
);

const source = (rel: string): string => JSON.stringify(path(rel));

/** The components with a small box: an empty sparkline, a group of checkboxes and a key hint. */
const entry = `
import { html, render } from ${source('./node_modules/@statebloom/view/dist/index.js')};
import { command, defineCommand } from ${source('./node_modules/@statebloom/view/dist/overlays/index.js')};
import { declarativeForm } from ${source('./src/forms/declarative-form-element.ts')};
import { sparkline } from ${source('./src/sparkline.ts')};
defineCommand();
render(html\`
  \${sparkline({ color: 'red', data: [], testId: 'sparkline' })}
  \${declarativeForm({
    commit: () => {}, initialValues: {}, parse: () => ({ data: {}, success: true }), submitLabel: 'Submit',
    fields: [{ kind: 'checkboxes', label: 'Days', name: 'days', options: [{ label: 'Monday', value: 'mon' }] }],
  })}
  \${command({ items: [{ id: 'save', label: 'Save', shortcut: 'S' }], label: 'Go' })}
\`, document.getElementById('boxes'));
`;
const SMALL_BOXES = ['[data-testid="sparkline"]', 'fieldset > div', 'kbd'];

async function bundle(project: string): Promise<string> {
  const input = join(project, 'entry.ts');
  writeFileSync(input, entry);
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: path('.'),
    build: { write: false, target: 'esnext', minify: false, rollupOptions: { input } },
  });
  const chunk = [result]
    .flat()
    .flatMap((r) => ('output' in r ? r.output : []))
    .find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  return chunk.code;
}

let theme: string;
let server: PolicyPage;
const sheets: Record<string, string> = {};

beforeAll(async () => {
  const project = mkdtempSync(join(tmpdir(), 'statebloom-ui-theme-'));
  try {
    server = await servePolicyPage({ '/boxes.js': await bundle(project) });
    const brand = {
      font: { $type: 'fontFamily', $value: [FONT, 'monospace'] },
      gray: { $type: 'color', $value: '#78716c' },
      yellow: { $type: 'color', $value: '#ffd500' },
    };
    writeFileSync(join(project, 'brand.json'), JSON.stringify(brand));
    const problems: string[] = [];
    const code = runThemeCli(
      ['brand.json', '--accent=yellow', '--neutral=gray', '--font=font', '--radius=3px'],
      { cwd: project, err: (line: string) => problems.push(line), out: () => {} }
    );
    if (code !== 0) throw new Error(problems.join('\n'));
    theme = readFileSync(join(project, 'theme.css'), 'utf8');
    sheets['styles.css'] = `${readFileSync(path('./styles.css'), 'utf8')}\n${theme}`;

    for (const [target, link] of [
      ['.', 'node_modules/@statebloom/ui'],
      ['../view', 'node_modules/@statebloom/view'],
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
        "@import './theme.css';",
        "@import '@statebloom/ui/layout.css' layer(components);",
        "@source './node_modules/@statebloom/ui/dist';",
        "@source './node_modules/@statebloom/view/dist';",
        `@source inline('${CLASSES.join(' ')}');`,
      ].join('\n')
    );
    const built = spawnSync(path('./node_modules/.bin/tailwindcss'), ['-i', 'app.css', '-o', '-'], {
      cwd: project,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (built.status !== 0) throw new Error(built.stderr);
    sheets['tokens.css and Tailwind'] = built.stdout;
  } finally {
    rmSync(project, { force: true, recursive: true });
  }
}, scaled(60_000));

afterAll(() => server?.close());

/** The declarations the command wrote for a theme. */
function written(name: string): Record<string, string> {
  const selector =
    name === 'light' ? ":where(:root, [data-theme='light']" : `:where([data-theme='${name}'])`;
  const block = theme.slice(theme.indexOf('{', theme.indexOf(selector)) + 1);
  return Object.fromEntries(
    [...block.slice(0, block.indexOf('}')).matchAll(/(--[\w-]+): ([^;]+);/g)].map(
      ([, key, value]) => [key!, value!]
    )
  );
}

describe.each([
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
] as const)('a brand theme in %s', (_, type) => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(() => browser?.close());

  // The mode is set as the page is made: Firefox on Linux can keep the old contrast of an open page.
  async function open(
    sheet: string,
    attribute = '',
    mode: Pick<BrowserContextOptions, 'colorScheme' | 'contrast'> = {},
    extra = ''
  ): Promise<Page> {
    const page = await browser.newPage(mode);
    const nested = ['light', ...THEMES.map(({ name }) => name)]
      .map((name) => `<div id="${name}" data-theme="${name}"></div>`)
      .join('');
    await page.goto(
      server.add(
        `<!doctype html><html lang="en" ${attribute}><head><title>t</title></head>` +
          `<body><main class="sb-page"><button class="${CLASSES.join(' ')}">Save</button></main>${nested}${extra}</body></html>`,
        [sheets[sheet]!]
      )
    );
    return page;
  }

  /** The properties of `written` that an element does not have, with what it has. */
  const differences = (page: Page, selector: string, name: string) =>
    page.$eval(
      selector,
      (element, expected) => {
        // Both sides through a property of the engine, which may write a number in its own way.
        const probe = document.createElement('i');
        document.body.append(probe);
        const as = (value: string) => {
          probe.style.color = value;
          return getComputedStyle(probe).color;
        };
        const style = getComputedStyle(element);
        const found = Object.entries(expected)
          .map(([key, value]) => [key, as(style.getPropertyValue(key)), as(value)])
          .filter(([, has, wants]) => has !== wants);
        probe.remove();
        return found;
      },
      written(name)
    );

  describe.each(['styles.css', 'tokens.css and Tailwind'])('after %s', (sheet) => {
    it(
      'has the brand in each pinned mode, on <html> and in a subtree',
      async () => {
        // One page for all modes: a new page for each is what takes the time here, and with other
        // browsers running it went over the deadline.
        const page = await open(sheet);
        for (const name of ['light', ...THEMES.map((one) => one.name)]) {
          await page.evaluate((mode) => (document.documentElement.dataset.theme = mode), name);
          expect(Object.keys(written(name)).length).toBeGreaterThan(20);
          expect(await differences(page, 'html', name), name).toEqual([]);
          for (const nested of ['light', 'dark']) {
            expect(await differences(page, `#${nested}`, nested), `${nested} in ${name}`).toEqual(
              []
            );
          }
        }
        await page.close();
        // Dozens of round trips to the browser.
      },
      scaled(30_000)
    );

    it.each([
      ['light', 'no-preference', 'light'],
      ['dark', 'no-preference', 'dark'],
      ['light', 'more', 'high-contrast'],
      ['dark', 'more', 'dark-high-contrast'],
    ] as const)(
      'has the brand where the system asks for %s and %s contrast',
      async (colorScheme, contrast, name) => {
        const page = await open(sheet, '', { colorScheme, contrast });
        expect(await differences(page, 'html', name)).toEqual([]);
        await page.close();
      }
    );

    it('prints light, whatever the mode', async () => {
      const page = await open(sheet, 'data-theme="dark"', {
        colorScheme: 'dark',
        contrast: 'more',
      });
      await page.emulateMedia({ media: 'print' });
      await expect
        .poll(() => differences(page, 'html', 'light'), { timeout: scaled(10_000) })
        .toEqual([]);
      expect(await differences(page, '#dark-high-contrast', 'light')).toEqual([]);
      await page.close();
    });

    it('paints components and the page with the colors, the radius and the font', async () => {
      const page = await open(sheet, 'data-theme="dark"');
      const found = await page.evaluate(() => {
        const button = getComputedStyle(document.querySelector('button')!);
        const main = getComputedStyle(document.querySelector('main')!);
        const root = getComputedStyle(document.documentElement);
        const probe = document.createElement('i');
        probe.style.backgroundColor = 'var(--sb-accent-strong)';
        probe.style.color = 'var(--sb-accent-contrast)';
        document.body.append(probe);
        const wants = getComputedStyle(probe);
        return {
          colors: [button.backgroundColor === wants.backgroundColor, button.color === wants.color],
          font: main.fontFamily,
          radius: button.borderTopLeftRadius,
          ring:
            root.getPropertyValue('--sb-focus-ring') ===
            root.getPropertyValue('--sb-accent-strong'),
        };
      });
      expect(found.colors).toEqual([true, true]);
      expect(found.radius).toBe('3px');
      expect(found.ring).toBe(true);
      expect(found.font).toMatch(/^".*", monospace$/);
      expect(found.font.replaceAll('\\', '')).toContain(FONT);
      await page.close();
    });

    it('gives the small boxes the small radius', async () => {
      const boxes = '<div id="boxes"></div><script type="module" src="/boxes.js"></script>';
      const page = await open(sheet, '', {}, boxes);
      for (const selector of SMALL_BOXES) {
        const radius = await page
          .locator(selector)
          .evaluate((element) => getComputedStyle(element).borderTopLeftRadius);
        // `--radius=3px` is the corner of a control, and this step is 6/10 of that one.
        expect(Number.parseFloat(radius), selector).toBeCloseTo(1.8, 1);
      }
      await page.close();
    });
  });
});
