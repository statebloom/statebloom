// @vitest-environment node
//
// `<sb-file-input>` on a page of its own, in three engines, under the page policy and with `styles.css`:
// what a server receives from a real submission, what the list shows after a real Back, that files are
// chosen and removed with the keyboard or by touch alone, that the component requests nothing, and the
// layout of long names, small screens and a held drag.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buffer } from 'node:stream/consumers';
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

// Each test opens a page and most of them send a form.
vi.setConfig({ testTimeout: scaled(30_000) });

const here = dirname(fileURLToPath(import.meta.url));

const entry = `
import { defineFileInput } from ${JSON.stringify(resolve(here, 'file-input.ts'))};
defineFileInput();
// A page kept alive in the back/forward cache has nothing to restore; this keeps it out.
addEventListener('unload', () => {});
const fields = () => [...document.querySelectorAll('sb-file-input')];
window.shown = () => fields().map((el) => [...el.querySelectorAll('bdi')].map((name) => name.textContent));
window.submitted = () => ['made', 'own'].map((name) =>
  new FormData(document.forms[0]).getAll(name).filter((file) => file.name !== '').map((file) => file.name));
addEventListener('pageshow', () => { window.ready = true; });
`;

const fixture = `<!doctype html><html lang="en" data-theme="light"><meta charset="utf-8"><title>files</title>
<meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/styles.css">
<form method="post" action="/post" enctype="multipart/form-data">
  <fieldset>
    <sb-file-input id="made" label="Made" name="made" multiple></sb-file-input>
    <sb-file-input id="own"><label>Own <input type="file" name="own" multiple></label></sb-file-input>
  </fieldset>
  <button id="send">Send</button>
</form>
<script type="module" src="/bundle.js"></script>`;

let server: PolicyPage;
/** Holds real files: the browser remembers a file by its place on the disk. */
let disk: string;
/** The last submission: field name and file name of each entry, and its text. */
let received: Array<readonly [field: string, name: string, text: string]> | undefined;

beforeAll(async () => {
  disk = mkdtempSync(join(tmpdir(), 'sb-file-input-files-'));
  for (const name of ['a.txt', 'b.txt', 'c.txt']) writeFileSync(join(disk, name), name);
  const dir = mkdtempSync(join(tmpdir(), 'sb-file-input-'));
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
  server = await servePolicyPage(
    {
      '/': fixture,
      '/pictures': fixture,
      '/bundle.js': code,
      '/styles.css': readFileSync(resolve(here, '../styles.css')),
    },
    {
      // Playwright takes a screenshot with a style of its own in the page.
      policy: (path) => (path === '/pictures' ? undefined : PAGE_POLICY),
      handle: ({ pathname }, respond, request) => {
        if (pathname !== '/post') return false;
        void buffer(request).then(async (body) => {
          const headers = { 'content-type': request.headers['content-type']! };
          const entries = [...(await new Response(body, { headers }).formData())];
          received = await Promise.all(
            entries.map(async ([field, value]) =>
              typeof value === 'string'
                ? ([field, '(text)', value] as const)
                : ([field, value.name, await value.text()] as const)
            )
          );
          respond('<!doctype html><title>received</title>');
        });
        return true;
      },
    }
  );
}, scaled(60_000));

afterAll(async () => {
  rmSync(disk, { force: true, recursive: true });
  await server?.close();
});

const text = (name: string) => ({
  buffer: Buffer.from(`text of ${name}`),
  mimeType: 'text/plain',
  name,
});

// `waitForFunction` evaluates in the page, which its policy refuses in Firefox.
const ready = (tab: Page) =>
  expect
    .poll(() => tab.evaluate('window.ready === true').catch(() => false), {
      timeout: scaled(10_000),
    })
    .toBe(true);
const shown = (tab: Page) => tab.evaluate('window.shown()');

/** Drops files of these names on `selector`, through the events a browser sends. */
const drop = (tab: Page, selector: string, names: readonly string[]) =>
  tab.locator(selector).evaluate((target, list) => {
    const dataTransfer = new DataTransfer();
    for (const name of list) dataTransfer.items.add(new File([`text of ${name}`], name));
    for (const type of ['dragenter', 'dragover', 'drop']) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    }
  }, names);

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

describe.each(engines)('sb-file-input in %s', (engine, type) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(() => browser?.close());

  const open = async (options: BrowserContextOptions = {}, path = '/'): Promise<Page> => {
    const context = await browser.newContext(options);
    context.setDefaultTimeout(scaled(10_000));
    const tab = await context.newPage();
    // While it has a listener, Playwright takes the file dialog. One added just before the key press can
    // come too late, and the browser then opens a dialog of its own.
    tab.on('filechooser', () => {});
    await tab.goto(new URL(path, server.url).href);
    await ready(tab);
    return tab;
  };
  const send = async (tab: Page): Promise<typeof received> => {
    received = undefined;
    await tab.locator('#send').click();
    await expect.poll(() => received, { timeout: scaled(10_000) }).toBeDefined();
    await tab.waitForURL('**/post');
    // An empty native input submits an empty file.
    return received!.filter(([, name]) => name !== '' && name !== 'undefined');
  };

  it('submits exactly the files it shows, under their own names, and requests nothing itself', async () => {
    const tab = await open();
    const requests: string[] = [];
    tab.on('request', (request) => requests.push(new URL(request.url()).pathname));
    const odd = 'exe\u202Egnp\u0007<b>.txt';
    for (const id of ['made', 'own']) {
      await tab.locator(`#${id} input`).setInputFiles([text('a.txt'), text(odd)]);
      await drop(tab, `#${id}`, ['c.txt', 'd.txt']);
      await tab.locator(`#${id}`).getByRole('button', { name: 'Remove a.txt' }).click();
      await tab.locator(`#${id}`).evaluate(async (el) => {
        const field = el as HTMLElement & {
          files: File[];
          fileStates: unknown;
          updateComplete: unknown;
        };
        field.fileStates = new Map([[field.files[0], { progress: 40, status: 'uploading' }]]);
        await field.updateComplete;
      });
    }
    const names = ['exe[U+202E]gnp[U+0007]<b>.txt', 'c.txt', 'd.txt'];
    expect(await shown(tab)).toEqual([names, names]);
    expect(requests).toEqual([]);
    expect(await send(tab)).toEqual(
      ['made', 'own'].flatMap((field) =>
        [odd, 'c.txt', 'd.txt'].map((name) => [field, name, `text of ${name}`])
      )
    );
    expect(requests).toEqual(['/post']);
    await tab.context().close();
  });

  it('submits nothing after a reset or in a disabled fieldset', async () => {
    const tab = await open();
    const choose = async () => {
      for (const id of ['made', 'own']) {
        await tab.locator(`#${id} input`).setInputFiles([text('a.txt')]);
      }
      await expect.poll(() => shown(tab)).toEqual([['a.txt'], ['a.txt']]);
    };
    await choose();
    await tab.evaluate(() => document.forms[0]!.reset());
    await expect.poll(() => shown(tab)).toEqual([[], []]);
    expect(await send(tab)).toEqual([]);

    await tab.goto(server.url);
    await ready(tab);
    await choose();
    await tab.evaluate(() => {
      document.querySelector('fieldset')!.disabled = true;
    });
    await expect
      .poll(() => tab.locator('[data-file-remove]:enabled, input:enabled').count())
      .toBe(0);
    expect(await send(tab)).toEqual([]);
    await tab.context().close();
  });

  it('shows after Back what the form would submit', async () => {
    const tab = await open();
    const onDisk = (...names: string[]) => names.map((name) => join(disk, name));
    await tab.locator('#made input').setInputFiles(onDisk('a.txt', 'b.txt'));
    await tab.locator('#made').getByRole('button', { name: 'Remove a.txt' }).click();
    await tab.locator('#own input').setInputFiles(onDisk('c.txt'));
    await send(tab);
    await tab.goBack({ waitUntil: 'commit' });
    await ready(tab);
    // Every engine chooses the files of an author's input again. Only Chromium does it in one that a
    // script rendered.
    const files = [engine === 'chromium' ? ['b.txt'] : [], ['c.txt']];
    await expect.poll(() => shown(tab)).toEqual(files);
    expect(await tab.evaluate('window.submitted()')).toEqual(files);
    expect((await send(tab))!.map(([, name]) => name)).toEqual(files.flat());
    await tab.context().close();
  });

  it.each(['made', 'own'])('chooses and removes with the keyboard alone (%s)', async (id) => {
    const tab = await open();
    const input = tab.locator(`#${id} input`);
    await input.focus();
    const chooser = tab.waitForEvent('filechooser');
    await tab.keyboard.press('Space');
    await (await chooser).setFiles([text('a.txt'), text('b.txt')]);
    const remove = tab.locator(`#${id} [data-file-remove]`);
    await expect.poll(() => remove.count()).toBe(2);
    // macOS leaves buttons out of the Tab order of WebKit unless the user turns that on.
    await input.focus();
    await tab.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab');
    await tab.keyboard.press('Enter');
    await tab.keyboard.press('Enter');
    expect(await remove.count()).toBe(0);
    expect(await input.evaluate((el) => el === document.activeElement)).toBe(true);
    await tab.context().close();
  });

  it.each(['made', 'own'])('chooses and removes by touch alone (%s)', async (id) => {
    const tab = await open({ hasTouch: true });
    const chooser = tab.waitForEvent('filechooser');
    await tab.locator(`#${id} input`).tap();
    await (await chooser).setFiles([text('a.txt')]);
    await tab.locator(`#${id} [data-file-remove]`).tap();
    expect(await tab.locator(`#${id} [data-file-remove]`).count()).toBe(0);
    await tab.context().close();
  });

  it.each([100, 200])('keeps a long name inside 320px at %i% text', async (percent) => {
    const tab = await open({ viewport: { height: 800, width: 320 } });
    await tab.evaluate((size) => {
      document.documentElement.style.fontSize = `${size}%`;
    }, percent);
    const names = [`${'long'.repeat(50)}.txt`, 'a name with several words in it.txt'];
    for (const id of ['made', 'own']) {
      await tab.locator(`#${id} input`).setInputFiles(names.map(text));
    }
    await expect.poll(() => tab.locator('bdi').count()).toBe(4);
    const measured = await tab.evaluate(() => ({
      buttons: [...document.querySelectorAll('[data-file-remove]')].map((button) => {
        const { height, width } = button.getBoundingClientRect();
        return Math.min(height, width);
      }),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      wide: [...document.querySelectorAll('bdi, [data-file-remove]')].filter(
        (el) => el.getBoundingClientRect().right > el.closest('li')!.getBoundingClientRect().right
      ).length,
    }));
    expect(measured).toMatchObject({ overflow: 0, wide: 0 });
    expect(Math.min(...measured.buttons)).toBeGreaterThanOrEqual(24);
    await tab.context().close();
  });

  it('makes the targets as large as --sb-target-min', async () => {
    const tab = await open();
    await tab.locator('#made input').setInputFiles([text('a.txt')]);
    await tab.locator('#own input').setInputFiles([text('a.txt')]);
    await tab.evaluate(() => document.documentElement.style.setProperty('--sb-target-min', '60px'));
    const heights = await tab
      .locator('sb-file-input :is(input, [data-file-remove])')
      .evaluateAll((targets) => targets.map((el) => el.getBoundingClientRect().height));
    expect(heights).toHaveLength(4);
    for (const height of heights) expect(height).toBeGreaterThanOrEqual(60);
    await tab.context().close();
  });

  it('draws the native input as its button alone, which hides the raw name beside it', async () => {
    const tab = await open({}, '/pictures');
    const input = tab.locator('#own input');
    const empty = await input.boundingBox();
    await input.setInputFiles([text('exe\u202Egnp.txt')]);
    const picture = await input.screenshot();
    expect(await input.boundingBox()).toEqual(empty);
    await tab.evaluate(
      () => ((document.querySelector('#own') as HTMLElement & { files: File[] }).files = [])
    );
    expect((await input.screenshot()).equals(picture)).toBe(true);
    await tab.context().close();
  });

  it('shows a held drag without moving anything, also in forced colors', async () => {
    // Playwright's WebKit keeps the colours of the page.
    const tab = await open({ forcedColors: 'active', reducedMotion: 'reduce' }, '/pictures');
    const field = tab.locator('#made');
    await field.locator('input').setInputFiles([text('a.txt')]);
    const boxes = () =>
      tab.evaluate(() =>
        [...document.querySelectorAll('form *')].map((el) => {
          const { height, width, x, y } = el.getBoundingClientRect();
          return [el.localName, x, y, width, height];
        })
      );
    const [before, picture] = [await boxes(), await tab.screenshot()];
    await field.evaluate((el) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([], 'b.txt'));
      el.dispatchEvent(
        new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer })
      );
    });
    expect(await field.getAttribute('data-dragging')).toBe('');
    expect(await tab.evaluate(() => document.getAnimations().length)).toBe(0);
    expect(await boxes()).toEqual(before);
    expect((await tab.screenshot()).equals(picture)).toBe(false);
    await tab.context().close();
  });
});
