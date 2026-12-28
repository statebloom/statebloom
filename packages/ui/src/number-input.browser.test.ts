// @vitest-environment node
//
// `<sb-number-input>` on a page of its own, in three engines, under the page policy and with `styles.css`:
// a real wheel over the focused field, a real submission and Back, Enter, and the layout in both
// directions, with large text and large targets.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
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

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

vi.setConfig({ testTimeout: scaled(30_000) });

const here = dirname(fileURLToPath(import.meta.url));

const entry = `
import { defineNumberInput } from ${JSON.stringify(resolve(here, 'number-input.ts'))};
defineNumberInput();
// A page kept alive in the back/forward cache has nothing to restore; this keeps it out.
addEventListener('unload', () => {});
window.read = () => [...document.querySelectorAll('sb-number-input')].map((el) => [
  el.querySelector('input').value, el.value, new FormData(el.form).get(el.name)]);
addEventListener('pageshow', () => { window.ready = true; });
`;

const fixture = `<!doctype html><html lang="en" data-theme="light"><meta charset="utf-8"><title>number</title>
<meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/fixture.css">
<form action="/sent">
  <sb-number-input label="Weight" name="weight" locale="de" min="0" value="5"></sb-number-input>
  <sb-number-input label="Depth" name="depth" locale="ar-EG" value="-1234.5"></sb-number-input>
  <button id="send">Send</button>
</form>
<div class="tall"></div>
<script type="module" src="/bundle.js"></script>`;

let server: PolicyPage;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-number-input-'));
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
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': code,
    '/fixture.css': '.tall { height: 4000px; }',
    '/sent': '<!doctype html><title>sent</title>',
    '/styles.css': readFileSync(resolve(here, '../styles.css')),
  });
}, scaled(60_000));

afterAll(() => server?.close());

// `waitForFunction` evaluates in the page, which its policy refuses in Firefox.
const ready = (tab: Page) =>
  expect
    .poll(() => tab.evaluate('window.ready === true').catch(() => false), {
      timeout: scaled(10_000),
    })
    .toBe(true);
const read = (tab: Page) => tab.evaluate('window.read()');

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

describe.each(engines)('sb-number-input in %s', (_engine, type) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(() => browser?.close());

  const open = async (options: BrowserContextOptions = {}): Promise<Page> => {
    const context = await browser.newContext(options);
    context.setDefaultTimeout(scaled(10_000));
    const tab = await context.newPage();
    await tab.goto(server.url);
    await ready(tab);
    return tab;
  };
  const weight = '[name="weight"] input';

  /** Shows 1234567.5 in the first field, and writes down which events it fires, and the digits before the
   * selection as the browser placed it: a listener on the window runs before that of the element. */
  const large = (tab: Page, locale: string) =>
    tab.evaluate(async (tag) => {
      const el = document.querySelector('sb-number-input') as HTMLElement & {
        locale: string;
        updateComplete: Promise<void>;
        value: number;
      };
      Object.assign(el, { locale: tag, value: 1_234_567.5 });
      await el.updateComplete;
      const heard: string[] = [];
      Object.assign(globalThis, { heard });
      for (const type of ['input', 'change']) el.addEventListener(type, () => heard.push(type));
      const digits = (): string[] => {
        const { selectionEnd, selectionStart, value } = el.querySelector('input')!;
        return [selectionStart, selectionEnd].map((at) =>
          value.slice(0, at ?? 0).replaceAll(/\D/g, '')
        );
      };
      Object.assign(globalThis, { digits });
      window.addEventListener(
        'mouseup',
        () => Object.assign(globalThis, { placed: [el.querySelector('input')!.value, digits()] }),
        true
      );
    }, locale);
  const state = (tab: Page) =>
    tab.locator(weight).evaluate((node) => {
      const input = node as HTMLInputElement;
      return {
        heard: (globalThis as unknown as { heard: string[] }).heard,
        selected: [input.selectionStart, input.selectionEnd],
        spoken: input.getAttribute('aria-valuetext')?.replaceAll(/\s/g, ' '),
        text: input.value.replaceAll(/\s/g, ' '),
      };
    });
  /** The place between the third and the fourth digit, in whatever font the machine has. */
  const afterThird = (tab: Page) =>
    tab.locator(weight).evaluate((node) => {
      const input = node as HTMLInputElement;
      const before = /^(?:\D*\d){3}/.exec(input.value)![0];
      const { font, letterSpacing, paddingLeft } = getComputedStyle(input);
      const pen = document.createElement('canvas').getContext('2d')!;
      pen.font = font;
      const spacing = (Number.parseFloat(letterSpacing) || 0) * before.length;
      return {
        x: Number.parseFloat(paddingLeft) + pen.measureText(before).width + spacing,
        y: input.clientHeight / 2,
      };
    });
  const text = '1234567,5';

  // The second spacing stands for a font with wider digits.
  it.each(['0px', '5px'])(
    'shows the number without group separators while the user is in the field (letter spacing %s)',
    async (spacing) => {
      const tab = await open();
      await large(tab, 'de');
      await tab.locator(weight).evaluate((input, value) => {
        (input as HTMLElement).style.letterSpacing = value;
      }, spacing);
      await tab.click(weight, { position: await afterThird(tab) });
      const [was, digits] = (await tab.evaluate('placed')) as [string, string[]];
      expect(was).toBe('1.234.567,5');
      expect(digits[0]).toBe('123');
      expect(await tab.evaluate('digits()')).toEqual(digits);
      expect(await state(tab)).toMatchObject({ heard: [], spoken: '1.234.567,5', text });
      // What is typed goes where the user pointed, and the number stays readable.
      await tab.keyboard.press('Backspace');
      await tab.keyboard.type('9');
      await tab.keyboard.press('Tab');
      const edited = `${digits[0]!.slice(0, -1)}9${'12345675'.slice(digits[0]!.length)}`;
      await expect.poll(async () => (await state(tab)).text.replaceAll(/\D/g, '')).toBe(edited);
      expect((await state(tab)).text).toMatch(/^\d\.\d{3}\.\d{3},\d$/);
      expect((await state(tab)).heard.filter((type) => type === 'change')).toHaveLength(1);
      await tab.context().close();
    }
  );

  it('keeps the caret at the digit a finger pointed at', async () => {
    const tab = await open({ hasTouch: true });
    await large(tab, 'de');
    await tab.tap(weight, { position: await afterThird(tab) });
    await expect.poll(async () => (await state(tab)).text).toBe(text);
    const [was, digits] = (await tab.evaluate('placed')) as [string, string[]];
    expect(was).toBe('1.234.567,5');
    expect(await tab.evaluate('digits()')).toEqual(digits);
    await tab.context().close();
  });

  it('selects the whole number with Tab and a double click, and what a drag covered', async () => {
    const tab = await open();
    // French groups with spaces, where a double click finds one group.
    await large(tab, 'fr');
    const whole = { heard: [], selected: [0, text.length], spoken: '1 234 567,5', text };
    const leave = async () => {
      await tab.locator(weight).evaluate((input) => (input as HTMLElement).blur());
      expect((await state(tab)).text).toBe('1 234 567,5');
    };
    await tab.evaluate(() => {
      const before = document.createElement('input');
      document.querySelector('form')!.prepend(before);
      before.focus();
    });
    await tab.keyboard.press('Tab');
    expect(await state(tab)).toEqual(whole);
    await leave();
    const position = await afterThird(tab);
    await tab.dblclick(weight, { position });
    expect(await state(tab)).toEqual(whole);
    await leave();
    const box = (await tab.locator(weight).boundingBox())!;
    const y = box.y + box.height / 2;
    await tab.mouse.move(box.x + 2, y);
    await tab.mouse.down();
    await tab.mouse.move(box.x + position.x, y, { steps: 3 });
    await tab.mouse.up();
    const [, digits] = (await tab.evaluate('placed')) as [string, string[]];
    expect(digits[0]).toBe('');
    expect(digits[1]).toBe('123');
    expect(await tab.evaluate('digits()')).toEqual(digits);
    await leave();
    // A drag that ends outside of the field.
    await tab.mouse.move(box.x + position.x, y);
    await tab.mouse.down();
    await tab.mouse.move(box.x + 2, y + 200, { steps: 3 });
    await tab.mouse.up();
    expect((await state(tab)).text).toBe(text);
    await tab.context().close();
  });

  it('leaves the wheel over the focused field to the page', async () => {
    const tab = await open();
    // Chromium changes a native number field only on a page that listens for the wheel.
    await tab.evaluate(() => document.addEventListener('wheel', () => {}, { passive: true }));
    await tab.focus(weight);
    await tab.hover(weight);
    await tab.mouse.wheel(0, 120);
    await expect.poll(() => tab.evaluate(() => scrollY)).toBeGreaterThan(0);
    expect(await read(tab)).toContainEqual(['5', 5, '5']);
    await tab.context().close();
  });

  it('sends plain numbers with Enter and shows them again after Back', async () => {
    const tab = await open();
    await tab.fill(weight, '1.234,5');
    await tab.press(weight, 'Enter');
    await tab.waitForURL('**/sent?*');
    expect(new URL(tab.url()).search).toBe('?weight=1234.5&depth=-1234.5');
    await tab.goBack({ waitUntil: 'commit' });
    await ready(tab);
    await expect.poll(() => read(tab)).toContainEqual(['1.234,5', 1234.5, '1234.5']);
    await tab.evaluate(() => document.forms[0]!.reset());
    await expect.poll(() => read(tab)).toContainEqual(['5', 5, '5']);
    await tab.context().close();
  });

  it('does not send a text that is no number', async () => {
    const tab = await open();
    await tab.fill(weight, '1.5');
    await tab.press(weight, 'Enter');
    await tab.click('#send');
    await expect.poll(() => tab.locator('[role="alert"]').count()).toBe(1);
    expect(new URL(tab.url()).pathname).toBe('/');
    expect(await read(tab)).toContainEqual(['1.5', null, '']);
    await tab.context().close();
  });

  it.each(['ltr', 'rtl'])(
    'puts the buttons at the inline end and the text at the start (%s)',
    async (dir) => {
      const tab = await open();
      const measured = await tab.evaluate((direction) => {
        document.documentElement.dir = direction;
        return [...document.querySelectorAll('sb-number-input')].map((el) => {
          const input = el.querySelector('input')!;
          const lefts = [...el.querySelectorAll('input, button')].map(
            (part) => part.getBoundingClientRect().left
          );
          // The same text in the same direction, in an element whose characters can be measured.
          const copy = document.createElement('span');
          copy.dir = input.dir;
          copy.textContent = input.value;
          document.body.append(copy);
          const characters = [...input.value].map((_, index) => {
            const range = document.createRange();
            range.setStart(copy.firstChild!, index);
            range.setEnd(copy.firstChild!, index + 1);
            return range.getBoundingClientRect().left;
          });
          copy.remove();
          return {
            align: getComputedStyle(input).textAlign,
            characters: characters.every(
              (left, index) => index === 0 || left > characters[index - 1]!
            ),
            direction: getComputedStyle(input).direction,
            order: lefts.map((left) => Math.sign(left - lefts[0]!)),
          };
        });
      }, dir);
      for (const { align, characters, direction, order } of measured) {
        expect(['left', 'start', '-webkit-left', 'right', '-webkit-right']).toContain(align);
        expect(/right/.test(align)).toBe(dir === 'rtl');
        expect(characters).toBe(true);
        expect(direction).toBe('ltr');
        expect(order).toEqual(dir === 'rtl' ? [0, -1, -1] : [0, 1, 1]);
      }
      await tab.context().close();
    }
  );

  it('cuts nothing at 320px with 200% text', async () => {
    const tab = await open({ viewport: { height: 800, width: 320 } });
    const cut = await tab.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
      const parts = [...document.querySelectorAll('sb-number-input :is(input, button)')];
      return {
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        parts: parts.filter(
          (part) =>
            part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 1
        ).length,
      };
    });
    expect(cut).toEqual({ page: 0, parts: 0 });
    await tab.context().close();
  });

  it('has buttons as large as --sb-target-min, and none while the field is readonly', async () => {
    const tab = await open();
    const buttons = tab.locator('[name="weight"] button');
    const sizes = await tab.evaluate(() => {
      document.documentElement.style.setProperty('--sb-target-min', '70px');
      return [...document.querySelectorAll('sb-number-input button')].map((button) => {
        const { height, width } = button.getBoundingClientRect();
        return Math.min(height, width);
      });
    });
    expect(sizes).toHaveLength(4);
    for (const size of sizes) expect(size).toBeGreaterThanOrEqual(70);
    expect(await buttons.first().isVisible()).toBe(true);
    await tab.locator(weight).evaluate((input) => input.toggleAttribute('readonly', true));
    expect(await buttons.first().isVisible()).toBe(false);
    await tab.context().close();
  });

  it('a finger on a button does not open the keyboard, and the mouse focuses the field', async () => {
    const tab = await open({ hasTouch: true });
    const up = tab.locator('[name="weight"] [data-number-step="1"]');
    const focused = () => tab.evaluate(() => document.activeElement!.localName);
    await up.tap();
    expect(await read(tab)).toContainEqual(['6', 6, '6']);
    expect(await focused()).not.toBe('input');
    await up.click();
    expect(await read(tab)).toContainEqual(['7', 7, '7']);
    expect(await focused()).toBe('input');
    // At the limit a press changes nothing, and the field keeps the focus.
    await tab.evaluate(() => {
      (document.querySelector('sb-number-input') as HTMLElement & { max: number }).max = 7;
    });
    await expect.poll(() => up.getAttribute('aria-disabled')).toBe('true');
    await up.click({ force: true });
    expect(await read(tab)).toContainEqual(['7', 7, '7']);
    expect(await focused()).toBe('input');
    await tab.context().close();
  });
});
