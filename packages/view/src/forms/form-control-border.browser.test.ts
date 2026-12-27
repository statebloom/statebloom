// @vitest-environment node
//
// The border of the text fields `view` paints (`<input>`, `<select>`, `<textarea>`, and the
// `<sb-combobox>` input) in a real engine. The border is the only visible boundary of these fields
// (their fill is close to the page), so it must reach 3:1 against both the field fill and the page
// (SC 1.4.11) in every built-in theme. jsdom resolves no stylesheet, so only a browser shows the
// border the checked-in ui stylesheet paints. The combobox source is bundled by Vite and served with
// the stylesheet from a loopback origin.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const comboboxPath = resolve(here, '../overlays/combobox.ts');
const formPath = resolve(here, 'form-associated-element.ts');
const stylesheet = readFileSync(resolve(here, '../../../ui/styles.css'), 'utf8');

const THEMES = ['light', 'dark', 'high-contrast', 'dark-high-contrast'] as const;
const CONTROLS = ['input', 'select', 'textarea', 'combobox'] as const;
type Control = (typeof CONTROLS)[number];

const entry = `
import { defineCombobox } from ${JSON.stringify(comboboxPath)};
import { formClasses } from ${JSON.stringify(formPath)};
defineCombobox();
const fields = document.getElementById('fields');
for (const [tag, id, className] of [
  ['input', 'input', formClasses.input],
  ['select', 'select', formClasses.select],
  ['textarea', 'textarea', formClasses.textarea],
]) {
  const element = document.createElement(tag);
  element.id = id;
  element.className = className;
  fields.append(element);
}
Object.assign(document.getElementById('combo'), {
  label: 'Fruit',
  options: [{ value: 'apple', label: 'Apple' }],
});
document.body.dataset.ready = 'true';
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>form border colours fixture</title>
<link rel="stylesheet" href="/styles.css">
<body style="background:var(--app-bg);color:var(--app-fg)">
<div id="fields" style="padding:24px;display:grid;gap:16px;width:320px">
<sb-combobox id="combo"></sb-combobox>
</div>
<script type="module" src="/bundle.js"></script>`;

// Each control's selector: the three native fields by id, the combobox by its own input.
const SELECTORS: Record<Control, string> = {
  input: '#input',
  select: '#select',
  textarea: '#textarea',
  combobox: '#combo [data-combobox-input]',
};

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-form-border-')), 'entry.ts');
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
let code: string;
let url: string;

beforeAll(async () => {
  code = await bundle();
  server = createServer((req, res) => {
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
  const listening = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', listening.resolve);
  await listening.promise;
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}, 60_000);

afterAll(() => {
  server?.close();
});

interface Painted {
  /** The page background and the field fill, as `rgb(r, g, b)`. */
  readonly appBg: string;
  /** Each control's border colour, read back as `rgb(r, g, b)`. */
  readonly borders: Record<Control, string>;
  readonly borderWidths: Record<Control, number>;
  readonly surface: string;
}

/** The computed border of every field, plus the page background and field fill. Every colour is read
 * back through a canvas so oklch and `rgb()` both come out as one `rgb(r, g, b)` string. */
const paint = (page: Page, selectors: Record<Control, string>): Promise<Painted> =>
  page.evaluate((selectorMap) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    const rgb = (value: string): string => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = '#000';
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      return `rgb(${r}, ${g}, ${b})`;
    };
    const probe = (value: string): string => {
      const element = document.createElement('div');
      element.style.backgroundColor = value;
      document.body.append(element);
      const painted = rgb(getComputedStyle(element).backgroundColor);
      element.remove();
      return painted;
    };
    const borders: Record<string, string> = {};
    const borderWidths: Record<string, number> = {};
    for (const [name, selector] of Object.entries(selectorMap)) {
      const style = getComputedStyle(document.querySelector(selector)!);
      borders[name] = rgb(style.borderTopColor);
      borderWidths[name] = Number.parseFloat(style.borderTopWidth);
    }
    return {
      appBg: probe('var(--app-bg)'),
      borders,
      borderWidths,
      surface: probe('var(--surface)'),
    } as Painted;
  }, selectors);

const luminance = (colour: string): number => {
  const [r = 0, g = 0, b = 0] = (colour.match(/\d+/g) ?? []).map(Number);
  const channel = (value: number): number => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

const contrast = (a: string, b: string): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};

async function open(
  browser: Browser,
  options: Parameters<Browser['newContext']>[0]
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  await page.waitForSelector(SELECTORS.combobox);
  return { context, page };
}

describe('text field borders in chromium', () => {
  let browser: Browser | undefined;

  beforeAll(async () => {
    browser = await chromium.launch();
  }, scaled(60_000));

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  it.each(THEMES)(
    'every field border reaches 3:1 against the field fill and the page in the %s theme',
    async (theme) => {
      const { context, page } = await open(browser!, { viewport: { width: 400, height: 600 } });
      try {
        await page.evaluate((name) => {
          document.documentElement.dataset.theme = name;
        }, theme);
        const painted = await paint(page, SELECTORS);
        for (const control of CONTROLS) {
          expect(painted.borderWidths[control], `${control} border width`).toBeGreaterThan(0);
          for (const background of [painted.surface, painted.appBg]) {
            expect(
              contrast(painted.borders[control]!, background),
              `${control} border against ${background} in the ${theme} theme`
            ).toBeGreaterThanOrEqual(3);
          }
        }
      } finally {
        await context.close();
      }
    },
    scaled(30_000)
  );
});
