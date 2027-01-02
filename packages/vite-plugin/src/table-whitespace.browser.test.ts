// @vitest-environment node
// One page, built with and without `stripTableWhitespace`, has to look the same in each engine: same pixels, same
// boxes, same text. It has what a minifier breaks, and a table in each place where whitespace is preserved.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout } from './timeout-scale.test.support.js';
import { statebloom } from './vite-statebloom-hmr.js';

const VIEW = path.resolve(import.meta.dirname, '../../view');
const STYLES = `
  body { font: 16px/1.5 monospace; margin: 8px; }
  td, th, caption { border: 1px solid; }
  .pre-wrap { white-space: pre-wrap; }
  .pre { white-space: pre; }
  .break-spaces { white-space: break-spaces; }
  .collapse { border-collapse: collapse; }
`;
const MAIN = `import { defineView, html, keyedRepeat, nothing } from '@statebloom/view';
customElements.define('x-chip', class extends HTMLElement {});
const rows = [1, 2, 3];
const table = (label: string) => html\`
  <table>
    <caption> \${label} <b>in</b> <b>bold</b> </caption>
    <colgroup> <col /> <col span="2" /> </colgroup>
    <thead>
      <tr> <th>one</th> <th> two </th> <th>three</th> </tr>
    </thead>
    <tbody>
      \${keyedRepeat(
        rows,
        (row) => row,
        (row) => html\`
          <tr>
            <td>\${row}</td>
            <td>
              <x-chip>one</x-chip> <x-chip>two</x-chip>
              <x-chip>three</x-chip>
            </td>
            \${row === 2 ? nothing : html\` <td> \${row} \${row} </td> \`}
          </tr>
        \`
      )}
      <tr>
        <td><pre>
  kept
    as it is </pre></td>
        <td><textarea rows="3">
 <tr> <td>
   text </textarea></td>
        <td class="pre-wrap">
          a  b
          <i>c</i> <i>d</i>
        </td>
      </tr>
      <!-- the last row -->
    </tbody>
  </table>
\`;
defineView({
  tag: 'my-page',
  state: () => ({}),
  template: () => html\`
    <x-chip>one</x-chip> <x-chip>two</x-chip>
    <section>\${table('plain')}</section>
    <section class="pre-wrap">\${table('pre-wrap')}</section>
    <section class="pre">\${table('pre')}</section>
    <section class="break-spaces">\${table('break-spaces')}</section>
    <section class="collapse">\${table('collapsed')}</section>
    <pre>\${table('in a pre')}</pre>
  \`,
});
`;

let app: string;
let served: PolicyPage;
beforeAll(async () => {
  app = realpathSync(mkdtempSync(path.join(tmpdir(), 'sb-table-whitespace-')));
  mkdirSync(path.join(app, 'src'));
  mkdirSync(path.join(app, 'node_modules/@statebloom'), { recursive: true });
  symlinkSync(VIEW, path.join(app, 'node_modules/@statebloom/view'));
  writeFileSync(path.join(app, 'package.json'), '{"type":"module"}');
  writeFileSync(path.join(app, 'src/main.ts'), MAIN);
  /** The files of the page `/<name>.html`. */
  const pageFiles = async (
    name: string,
    stripTableWhitespace: boolean
  ): Promise<Record<string, string>> => {
    const { output } = (await build({
      base: './',
      build: { rolldownOptions: { input: 'src/main.ts' }, write: false },
      configFile: false,
      logLevel: 'silent',
      plugins: [statebloom({ stripTableWhitespace })],
      root: app,
    })) as Rolldown.RolldownOutput;
    const files: Record<string, string> = {
      [`/${name}.html`]: `<!doctype html><html lang="en"><head><title>x</title><link rel="stylesheet" href="/styles.css"></head><body><my-page></my-page><script type="module" src="/${name}/${output[0].fileName}"></script></body></html>`,
    };
    for (const file of output)
      if (file.type === 'chunk') files[`/${name}/${file.fileName}`] = file.code;
    return files;
  };
  served = await servePolicyPage(
    {
      ...(await pageFiles('kept', false)),
      ...(await pageFiles('stripped', true)),
      '/styles.css': STYLES,
    },
    // Playwright adds an inline style to a page while it takes a screenshot.
    { deliberate: (violation) => violation.startsWith('style-src-elem inline at the page') }
  );
}, scaledTimeout(30_000));

afterAll(async () => {
  await served?.close();
  rmSync(app, { force: true, recursive: true });
});

/** What a person sees of the page, and what the transform is meant to change. */
async function read(page: Page) {
  const shown = await page.evaluate(() => ({
    boxes: [...document.querySelectorAll('my-page *')].map((element) => {
      const { height, width, x, y } = element.getBoundingClientRect();
      return [element.localName, x, y, width, height];
    }),
    fields: [...document.querySelectorAll('textarea')].map(({ value }) => value),
    text: document.body.innerText,
  }));
  const between = await page.evaluate(
    () =>
      [...document.querySelectorAll('table, thead, tbody, tr, colgroup')].flatMap((part) =>
        [...part.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE)
      ).length
  );
  return { between, pixels: await page.screenshot({ fullPage: true }), shown };
}

describe.each([
  ['Chromium', chromium],
  ['Firefox', firefox],
  ['WebKit', webkit],
])('in %s', (_, engine) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await engine.launch();
  }, scaledTimeout(30_000));
  afterAll(() => browser?.close());

  it(
    'looks the same with and without the whitespace between the parts of a table',
    async () => {
      const page = await browser.newPage();
      const open = async (name: string) => {
        await page.goto(new URL(`/${name}.html`, served.url).href);
        await page.locator('my-page td').first().waitFor();
        return read(page);
      };
      const kept = await open('kept');
      const stripped = await open('stripped');

      expect(kept.between).toBeGreaterThan(100);
      expect(stripped.between).toBe(0);
      expect(stripped.shown).toEqual(kept.shown);
      expect(stripped.pixels.equals(kept.pixels)).toBe(true);
    },
    scaledTimeout(30_000)
  );
});
