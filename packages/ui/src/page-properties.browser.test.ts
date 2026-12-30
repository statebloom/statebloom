// @vitest-environment node
//
// The token custom properties are named `--sb-*` so that a page which has a `border` or
// `surface` property of its own does not restyle the components. Observed against the checked-in
// `styles.css`: the components are painted with and without a page stylesheet that sets every
// token's short name to red, and their computed colours must not differ.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const source = (file: string): string => JSON.stringify(resolve(here, file));

const entry = `
import { html, render } from ${source('../node_modules/@statebloom/view/dist/index.js')};
import { badge } from ${source('badge.ts')};
import { button } from ${source('button.ts')};
import { card } from ${source('card.ts')};
import { openDialog } from ${source('dialog.ts')};
import { declarativeForm } from ${source('forms/declarative-form-element.ts')};
import { progress } from ${source('progress.ts')};
import { defineInput } from ${source('input.ts')};
import { defineSlider } from ${source('slider.ts')};
import { defineSwitch } from ${source('switch.ts')};
import { defineCheckbox } from ${source('checkbox.ts')};
defineInput();
defineSlider();
defineSwitch();
defineCheckbox();
render(
  html\`
    \${button({ variant: 'primary' }, 'Primary')}
    \${button({ variant: 'outline' }, 'Outline')}
    \${badge({ tone: 'warning' }, 'Badge')}
    \${card({}, 'Card')}
    \${progress({ label: 'Progress', value: 40 })}
    \${declarativeForm({ fields: [], initialValues: {}, commit: () => {}, parse: () => ({ success: true, data: {} }), submitLabel: 'Submit' })}
    <sb-input label="Name" hint="Hint" error="Error"></sb-input>
    <sb-slider label="Slider" value="30"></sb-slider>
    <sb-switch label="Switch" checked></sb-switch>
    <sb-checkbox label="Checkbox" checked></sb-checkbox>
  \`,
  document.getElementById('root')
);
openDialog({ heading: 'Dialog', description: 'Description', message: 'Message', onClose: () => {} });
`;

const fixture = (pageCss: boolean): string => `<!doctype html><html data-theme="light">
<meta charset="utf-8"><title>page properties fixture</title>
<link rel="stylesheet" href="/styles.css">
${pageCss ? '<link rel="stylesheet" href="/page.css">' : ''}
<div id="root"></div>
<script type="module" src="/bundle.js"></script>`;

/** Every token's name without `sb-`, except the radii, whose short names are Tailwind's keys. */
const shortNames = (tokensCss: string): string[] => [
  ...new Set(
    [...tokensCss.matchAll(/^\s*--sb-([\w-]+):/gm)]
      .map(([, name = '']) => name)
      .filter((name) => !name.startsWith('radius-'))
  ),
];

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-page-properties-')), 'entry.ts');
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

let plain: PolicyPage;
let styled: PolicyPage;
let browser: Browser | undefined;
let names: string[];

beforeAll(async () => {
  names = shortNames(readFileSync(resolve(here, '../tokens.css'), 'utf8'));
  const files = {
    '/bundle.js': await bundle(),
    '/styles.css': readFileSync(resolve(here, '../styles.css'), 'utf8'),
    '/page.css': `:root { ${names.map((name) => `--${name}: red;`).join(' ')} }`,
  };
  plain = await servePolicyPage({ ...files, '/': fixture(false) });
  styled = await servePolicyPage({ ...files, '/': fixture(true) });
  browser = await chromium.launch();
}, scaled(60_000));

afterAll(async () => {
  await browser?.close().catch(() => undefined);
  await plain?.close();
  await styled?.close();
}, scaled(30_000));

/** The colours of every element of the page, the focused first button included. */
async function colours(url: string): Promise<string[]> {
  const page = await browser!.newPage({ reducedMotion: 'reduce' });
  try {
    await page.goto(url);
    await page.waitForSelector('dialog[open]');
    await page.waitForSelector('sb-checkbox input, sb-checkbox button');
    await page.keyboard.press('Tab');
    return await page.evaluate(() => {
      for (const animation of document.getAnimations()) animation.finish();
      return [...document.querySelectorAll('html, body, body *')].map((element) => {
        const style = getComputedStyle(element);
        return [
          element.localName,
          style.color,
          style.backgroundColor,
          style.borderTopColor,
          style.outlineColor,
          style.outlineWidth,
          style.boxShadow,
          style.fill,
          style.stroke,
          style.strokeWidth,
          getComputedStyle(element, '::backdrop').backgroundColor,
        ].join(' | ');
      });
    });
  } finally {
    await page.close();
  }
}

describe('a page with custom properties of its own, in Chromium', () => {
  it('paints the components as before when it sets --sb-border, --sb-surface and the like', async () => {
    expect(names).toContain('border');
    expect(names).toContain('surface');
    const before = await colours(plain.url);
    expect(before.length).toBeGreaterThan(30);
    expect(await colours(styled.url)).toEqual(before);
  });
});
