// @vitest-environment node
//
// The `size` scale of the form controls, the hover and pressed looks of `button()`, and the
// skeleton's reduced-motion stop, observed in Chromium against the checked-in `styles.css`: a class
// string proves only that a class is emitted, while these need the compiled rule, the cascade and
// layout. The components are bundled by Vite and served with the stylesheet from a loopback origin.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const source = (file: string): string => JSON.stringify(resolve(here, file));

const TONES = ['accent', 'neutral', 'info', 'success', 'warning', 'destructive'] as const;
const SIZES = ['sm', 'md', 'lg'] as const;

const entry = `
import { html, render } from ${source('../node_modules/@statebloom/view/dist/view.js')};
import { button } from ${source('button.ts')};
import { defineInput } from ${source('input.ts')};
import { defineDeclarativeForm } from ${source('forms/declarative-form-element.ts')};
import { selectTriggerClass } from ${source('select.ts')};
import { skeleton } from ${source('skeleton.ts')};
import { defineTextarea } from ${source('textarea.ts')};
defineInput();
defineTextarea();
defineDeclarativeForm();
const tones = ${JSON.stringify(TONES)};
const sizes = ${JSON.stringify(SIZES)};
render(
  html\`
    \${tones.map((tone) => button({ testId: 'subtle-' + tone, tone, variant: 'subtle' }, tone))}
    \${button({ testId: 'primary', variant: 'primary' }, 'Primary')}
    \${skeleton({ testId: 'skeleton' })}
    <sb-declarative-form .configuration=\${{ cancelLabel: 'Cancel', fields: [], initialValues: {}, onCancel: () => {}, onCommit: () => {}, parse: () => ({ success: true, data: {} }), submitLabel: 'Submit' }}></sb-declarative-form>
    \${sizes.map((size) => html\`<sb-input data-size=\${size} .configuration=\${{ label: 'Name ' + size, size }}></sb-input>\`)}
    \${sizes.map((size) => html\`<sb-textarea data-size=\${size} .configuration=\${{ label: 'Note ' + size, size }}></sb-textarea>\`)}
    \${sizes.map((size) => html\`<div data-select-size=\${size} class=\${selectTriggerClass({ size })}>Choose</div>\`)}
  \`,
  document.getElementById('root')
);
`;

const fixture = `<!doctype html><html data-theme="light"><meta charset="utf-8"><title>sizes fixture</title>
<link rel="stylesheet" href="/styles.css">
<div id="root" style="width: 320px"></div>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-sizes-')), 'entry.ts');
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

let server: Server;
let browser: Browser | undefined;
let page: Page;

beforeAll(async () => {
  const code = await bundle();
  const css = readFileSync(resolve(here, '../styles.css'), 'utf8');
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(code);
    } else if (req.url === '/styles.css') {
      res.setHeader('content-type', 'text/css');
      res.end(css);
    } else {
      res.setHeader('content-type', 'text/html');
      res.end(fixture);
    }
  });
  const listening = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', listening.resolve);
  await listening.promise;
  browser = await chromium.launch();
  page = await browser.newPage();
  const { port } = server.address() as AddressInfo;
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForSelector('[data-select-size="lg"]');
  await page.waitForSelector('sb-textarea[data-size="lg"] textarea');
}, scaled(60_000));

afterAll(async () => {
  await page?.close().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  server?.close();
}, scaled(30_000));

// The buttons carry `transition-colors`, so a colour read straight after a hover or press is the
// start of a transition; finishing the running CSS transitions (not the skeleton's infinite pulse,
// which cannot finish) reads the value they settle on.
const style = (selector: string, property: string): Promise<string> =>
  page.$eval(
    selector,
    (el, name) => {
      for (const animation of el.getAnimations()) {
        if ('transitionProperty' in animation) animation.finish();
      }
      return getComputedStyle(el).getPropertyValue(name);
    },
    property
  );

const height = (selector: string): Promise<number> =>
  page.$eval(selector, (el) => el.getBoundingClientRect().height);

describe('form control sizes in Chromium', () => {
  it.each([
    ['sm', 32],
    ['md', 40],
    ['lg', 48],
  ] as const)('an %s input is %ipx tall', async (size, px) => {
    expect(await height(`sb-input[data-size="${size}"] input`)).toBe(px);
  });

  it.each([
    ['sm', 32],
    ['md', 40],
    ['lg', 48],
  ] as const)('an %s select trigger is %ipx tall', async (size, px) => {
    expect(await height(`[data-select-size="${size}"]`)).toBe(px);
  });

  it('a textarea starts taller at each size step', async () => {
    const [sm, md, lg] = await Promise.all(
      SIZES.map((size) => height(`sb-textarea[data-size="${size}"] textarea`))
    );
    expect(md).toBe(110);
    expect(sm).toBeLessThan(md!);
    expect(lg).toBeGreaterThan(md!);
  });
});

describe('button hover and pressed looks in Chromium', () => {
  it.each(TONES)('a subtle %s button changes its background on hover', async (tone) => {
    const selector = `[data-testid="subtle-${tone}"]`;
    await page.mouse.move(0, 0);
    const rest = await style(selector, 'background-color');
    await page.hover(selector);
    expect(await style(selector, 'background-color')).not.toBe(rest);
    await page.mouse.move(0, 0);
  });

  it('a pressed button moves down one pixel and takes its pressed background', async () => {
    const selector = '[data-testid="primary"]';
    await page.mouse.move(0, 0);
    const rest = await style(selector, 'background-color');
    expect(await style(selector, 'translate')).toBe('none');
    await page.hover(selector);
    await page.mouse.down();
    try {
      expect(await style(selector, 'translate')).toBe('0px 1px');
      expect(await style(selector, 'background-color')).not.toBe(rest);
    } finally {
      await page.mouse.up();
    }
  });
});

describe('brand accent in Chromium', () => {
  it('recolours the default primary button and the declarative form submit button alike', async () => {
    await page.mouse.move(0, 0);
    const brand = await page.addStyleTag({
      content: ':root { --accent-strong: rgb(200, 0, 120); }',
    });
    try {
      expect(await style('[data-testid="primary"]', 'background-color')).toBe('rgb(200, 0, 120)');
      expect(await style('sb-declarative-form button[type="submit"]', 'background-color')).toBe(
        'rgb(200, 0, 120)'
      );
    } finally {
      await brand.evaluate((node: Element) => node.remove());
    }
  });
});

describe('skeleton motion in Chromium', () => {
  it('pulses by default and stops when the user asks for reduced motion', async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect(await style('[data-testid="skeleton"]', 'animation-name')).toBe('pulse');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await style('[data-testid="skeleton"]', 'animation-name')).toBe('none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  });
});
