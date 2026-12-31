// @vitest-environment node
//
// The development check for a missing stylesheet (SB415), in three engines, on pages with real builds of
// Tailwind: the setup of the README, and the same without one of its lines.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const local = (file: string): string => JSON.stringify(resolve(here, file));
const temp = mkdtempSync(join(tmpdir(), 'sb-stylesheet-check-'));

const ENTRY = `
import { html, render } from ${local('../node_modules/@statebloom/view/dist/index.js')};
import { button } from ${local('button.ts')};
render(html\`\${button({}, 'Save')}\`, document.getElementById('components'));
`;

async function bundle(nodeEnv: string): Promise<string> {
  const input = join(temp, `${nodeEnv}.ts`);
  writeFileSync(input, ENTRY);
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: here,
    define: { 'process.env.NODE_ENV': JSON.stringify(nodeEnv) },
    build: { write: false, target: 'esnext', minify: false, rollupOptions: { input } },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
    'output' in r ? r.output : []
  );
  const chunk = outputs.find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  return chunk.code;
}

const VARIANTS = `@import '${resolve(here, '../variants.css')}';`;
const UI = `@source '${resolve(here, '../dist')}';`;
const VIEW = `@source '${resolve(here, '../../view/dist')}';`;

/** The output of Tailwind for the entry of the README with `lines`. */
function tailwind(name: string, lines: readonly string[]): string {
  const root = createRequire(resolve(here, '../../../package.json'));
  const input = join(temp, `${name}.css`);
  const sheets = [`@import '${root.resolve('tailwindcss/index.css')}';`, ...lines];
  writeFileSync(input, sheets.join('\n'));
  const cli = resolve(here, '../node_modules/.bin/tailwindcss');
  return execFileSync(cli, ['-i', input, '-o', '-'], { cwd: temp, encoding: 'utf8' });
}

const page = (sheets: readonly string[], script = '/development.js'): string =>
  `<!doctype html><html data-theme="light"><meta charset="utf-8"><title>Styles</title>${sheets
    .map((href) => `<link rel="stylesheet" href="${href}">`)
    .join(
      ''
    )}<body><div id="components"></div><script type="module" src="${script}"></script></body></html>`;

let server: PolicyPage;
beforeAll(async () => {
  server = await servePolicyPage({
    '/development.js': await bundle('development'),
    '/production.js': await bundle('production'),
    '/styles.css': readFileSync(resolve(here, '../styles.css'), 'utf8'),
    '/own.css': ':root { --sb-styles: own }',
    '/complete.css': tailwind('complete', [VARIANTS, UI, VIEW]),
    '/no-sources.css': tailwind('no-sources', [VARIANTS]),
    '/no-view.css': tailwind('no-view', [VARIANTS, UI]),
    '/no-variants.css': tailwind('no-variants', [UI, VIEW]),
    '/prebuilt': page(['/styles.css']),
    '/tailwind': page(['/complete.css']),
    '/none': page([]),
    '/none-own': page(['/own.css']),
    '/none-production': page([], '/production.js'),
    '/tailwind-no-sources': page(['/no-sources.css']),
    '/tailwind-no-view': page(['/no-view.css']),
    '/tailwind-no-variants': page(['/no-variants.css']),
  });
}, scaled(120_000));
afterAll(() => server?.close());

it('leaves a production bundle', async () => {
  expect(await bundle('development')).toContain('SB415');
  expect(await bundle('production')).not.toMatch(/SB415|--sb-styles-ui|checkStylesheet/);
});

describe.each([chromium, firefox, webkit].map((type) => [type.name(), type] as const))(
  'the stylesheet check in %s',
  (_name, type) => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await type.launch();
    }, scaled(60_000));
    afterAll(() => browser?.close());

    /** The console messages of the page at `path`, after the check had its time. */
    async function messages(path: string): Promise<string[]> {
      const opened = await browser.newPage();
      const texts: string[] = [];
      opened.on('console', (message) => texts.push(message.text()));
      await opened.goto(new URL(path, server.url).href, { waitUntil: 'load' });
      await opened.locator('#components button').waitFor();
      await opened.waitForTimeout(800);
      await opened.close();
      return texts.filter((text) => text.includes('SB415'));
    }

    it.each(['/prebuilt', '/tailwind', '/none-own', '/none-production'])(
      'says nothing on %s',
      async (path) => {
        expect(await messages(path)).toEqual([]);
      }
    );

    it.each([
      ['/none', /No stylesheet of StateBloom.*@statebloom\/ui\/styles\.css.*--sb-styles: own/],
      [
        '/tailwind-no-sources',
        /does not read @statebloom\/ui and @statebloom\/view.*@source '[^']*ui\/dist'; @source '[^']*view\/dist'/,
      ],
      [
        '/tailwind-no-view',
        /does not read @statebloom\/view,.*path from that file: @source '[^']*view\/dist'/,
      ],
      ['/tailwind-no-variants', /does not have @statebloom\/ui\/variants\.css.*@import/],
    ])('names what is missing on %s, once', async (path, expected) => {
      const found = await messages(path);
      expect(found).toEqual([expect.stringMatching(expected)]);
      expect(found[0]).toMatch(/^\[SB415\].*#missing-stylesheet/);
    });
  }
);
