// @vitest-environment node
//
// `styles.css` beside a page that has a stylesheet of its own (#1028), in three engines. The page uses
// the class names Tailwind uses too, as Bootstrap and most hand-written stylesheets do. The components
// bring no rule for them, so the page looks as it did without the sheet; and the components carry none of
// them, so the page's rules do not reach the components.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const source = (file: string): string => JSON.stringify(resolve(here, file));

/** Class names a page may well use, each of them a Tailwind utility. */
const NAMES =
  'absolute block border collapse container filter fixed flex grid group hidden inline invisible outline relative resize ring rounded shadow static sticky table transform transition truncate underline uppercase visible'.split(
    ' '
  );

/** The page's own stylesheet: a rule for some of the names, as Bootstrap has them, and none for others. */
const HOST_CSS = `
.collapse:not(.show) { display: none; }
.container { width: 80%; padding: 12px; border: 2px solid teal; margin: 0 auto; }
.hidden { opacity: 0.5; }
.flex, .grid, .block, .inline, .relative { color: rgb(200, 0, 0); letter-spacing: 3px; }
.border { border: 3px dashed purple; }
.rounded, .shadow, .truncate { padding: 9px; background: rgb(255, 255, 0); }
.group:hover * { color: red; }
.box { width: 200px; padding: 20px; border: 5px solid; }
.wait { animation: spin 4s linear infinite; }
@keyframes spin { to { opacity: 0; } }
`;

const HOST = `<main id="host">
  <h1>Orders</h1><p class="box">A paragraph</p><ul><li>One</li></ul><button>Send</button><input value="a">
  <div class="collapse show" id="expanded">An expanded section</div><div class="wait">Wait</div>
  ${NAMES.map((name) => `<div class="${name}"><span>${name}</span></div>`).join('\n  ')}
</main>`;

const entry = `
import { html, render } from ${source('../node_modules/@statebloom/view/dist/index.js')};
import { button } from ${source('button.ts')};
import { card } from ${source('card.ts')};
import { checkbox } from ${source('checkbox.ts')};
import { input } from ${source('input.ts')};
import { sideNav } from ${source('side-nav.ts')};
import { spinner } from ${source('spinner.ts')};
import { switchControl } from ${source('switch.ts')};
import { tabs } from ${source('tabs.ts')};
render(
  html\`
    \${button({ variant: 'primary' }, 'Save')} \${card({}, 'Card')} \${spinner({ label: 'Loading' })}
    \${input({ label: 'Name', hint: 'Hint' })} \${switchControl({ label: 'Alerts', checked: true })}
    \${checkbox({ label: 'All', checked: true })}
    \${tabs({ label: 'Views', value: 'a', tabs: [{ content: 'A', value: 'a' }] })}
    \${sideNav({}, html\`<ul><li><a href="#x">Home</a></li></ul>\`)}
  \`,
  document.getElementById('components')
);
`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-host-page-')), 'entry.ts');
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

const link = (href: string): string => `<link rel="stylesheet" href="${href}">`;
const page = (sheets: readonly string[], body: string): string =>
  `<!doctype html><html data-theme="light"><meta charset="utf-8"><title>Host page</title>${sheets
    .map(link)
    .join('')}<body>${body}<script type="module" src="/bundle.js"></script></body></html>`;
const COMPONENTS = '<div id="components"></div>';

let server: PolicyPage;

beforeAll(async () => {
  server = await servePolicyPage({
    '/bundle.js': await bundle(),
    '/components-only': page(['/body.css', '/styles.css'], COMPONENTS),
    '/components-first': page(['/styles.css', '/body.css', '/host.css'], HOST + COMPONENTS),
    '/host-first': page(['/body.css', '/host.css', '/styles.css'], HOST + COMPONENTS),
    '/host-only': page(['/body.css', '/host.css'], HOST + COMPONENTS),
    // The tokens set `color-scheme` on the root for the theme in use; a page's own declaration wins.
    '/body.css': ':root { color-scheme: light } body { margin: 0; font: 16px/1.5 sans-serif; }',
    '/host.css': HOST_CSS,
    '/styles.css': readFileSync(resolve(here, '../styles.css'), 'utf8'),
  });
}, scaled(60_000));
afterAll(() => server?.close());

describe.each([chromium, firefox, webkit].map((type) => [type.name(), type] as const))(
  'styles.css on a page with its own classes, in %s',
  (_name, type) => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await type.launch();
    }, scaled(60_000));
    afterAll(() => browser?.close());

    /** Every computed style of the elements in `root`, one entry per element. */
    async function styles(path: string, root: string, leave: readonly string[] = []) {
      const tab = await browser.newPage({ reducedMotion: 'reduce' });
      try {
        await tab.goto(new URL(path, server.url).href);
        await tab.waitForSelector('sb-tabs [role="tab"]', { state: 'attached' });
        return await tab.evaluate(
          ([selector, skipped]) => {
            for (const animation of document.getAnimations()) animation.cancel();
            return [...document.querySelectorAll(`${selector}, ${selector} *`)].map((element) => {
              const style = getComputedStyle(element);
              const values = [...style]
                .filter((name) => !name.startsWith('--') && !skipped.includes(name))
                .map((name) => `${name}: ${style.getPropertyValue(name)}`);
              return [`${element.localName}.${element.getAttribute('class') ?? ''}`, ...values];
            });
          },
          [root, leave] as const
        );
      } finally {
        await tab.close();
      }
    }

    it.each(['/components-first', '/host-first'])(
      'leaves the page as it was (%s)',
      async (path) => {
        const alone = await styles('/host-only', '#host');
        expect(alone.length).toBeGreaterThan(NAMES.length * 2);
        expect(await styles(path, '#host')).toEqual(alone);
      }
    );

    it.each(['/components-first', '/host-first'])(
      'keeps the page’s classes off the components (%s)',
      async (path) => {
        const read = async (from: string): Promise<unknown> => {
          const tab = await browser.newPage({ reducedMotion: 'reduce' });
          try {
            await tab.goto(new URL(from, server.url).href);
            await tab.waitForSelector('sb-tabs [role="tab"]', { state: 'attached' });
            return await tab.$$eval('#components *', (elements) =>
              elements.map((element) => {
                const style = getComputedStyle(element);
                const { backgroundColor, borderTopWidth, color, display, height, padding } = style;
                const { letterSpacing } = style;
                return [
                  element.localName,
                  {
                    backgroundColor,
                    borderTopWidth,
                    color,
                    display,
                    height,
                    letterSpacing,
                    padding,
                  },
                ];
              })
            );
          } finally {
            await tab.close();
          }
        };
        expect(await read(path)).toEqual(await read('/components-only'));
      }
    );
  }
);
