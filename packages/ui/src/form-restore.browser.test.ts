// @vitest-environment node
//
// What the browser itself writes into a form: a real Back navigation in each engine, and Chromium's real
// autofill. Each runs over a control the author wrote inside the tag and one the element rendered. After
// it, what a control shows, reads and submits has to agree. `zz-text` is a text field made with the same
// parts as `sb-switch`, for an authored `<input>`.
import { createRequire } from 'node:module';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const local = (file: string): string => JSON.stringify(resolve(here, file));
// The temporary entry file cannot resolve a bare specifier.
const { resolve: resolvePackage } = createRequire(import.meta.url);
const shared = (entry: string): string =>
  JSON.stringify(resolvePackage(`@statebloom/view${entry}`));

const entry = `
import { defineCombobox } from ${shared('/overlays')};
import { defineElement, defineRadioGroup } from ${shared('')};
import { declaredElement, declareElement } from ${shared('/element')};
import { formControl } from ${shared('/forms')};
import { defineInput } from ${local('input.ts')};
import { defineSwitch } from ${local('switch.ts')};
const declaration = declareElement({
  props: {
    name: '',
    required: false,
    value: { default: '', defaultProperty: 'defaultValue' },
  },
  control: { authored: 'input', native: ['name', 'required', 'value'], rendered: 'input' },
});
class TextElement extends formControl(declaredElement(declaration)) {
  get authoredControl() { return this.control; }
}
defineElement('zz-text', TextElement);
defineCombobox();
defineInput();
defineRadioGroup();
defineSwitch();
const byId = (id) => document.getElementById(id);
byId('number').configuration = { autocomplete: 'cc-number', label: 'Card number' };
byId('month').configuration = { autocomplete: 'cc-exp-month', label: 'Expiry month' };
byId('year').configuration = { autocomplete: 'cc-exp-year', label: 'Expiry year' };
byId('note').configuration = { label: 'Note' };
byId('city').configuration = {
  label: 'City',
  options: [{ label: 'Athens', value: 'ath' }, { label: 'Berlin', value: 'ber' }],
};
// A page kept alive in the back/forward cache has nothing to restore; this keeps it out.
addEventListener('unload', () => {});
window.read = () => ({
  entries: Object.fromEntries(new FormData(document.forms[0])),
  shown: Object.fromEntries([...document.querySelectorAll('sb-switch')].map((el) => {
    const control = el.querySelector('input, button');
    return [el.id, control.checked ?? control.getAttribute('aria-checked') === 'true'];
  })),
  text: Object.fromEntries([...document.querySelectorAll('zz-text, sb-input, sb-combobox')].map(
    (el) => [el.id, el.querySelector('input').value]
  )),
  values: Object.fromEntries([...document.querySelectorAll('[id]')].map(
    (el) => [el.id, el.localName === 'sb-switch' ? el.checked : el.value]
  )),
});
window.ready = true;
`;

const page = `<!doctype html><meta charset="utf-8"><title>restore</title>
<form action="/pay" method="post">
  <sb-switch id="authored"><label>Authored <input type="checkbox" name="authored" checked></label></sb-switch>
  <sb-switch id="rendered" name="rendered" label="Rendered" checked></sb-switch>
  <sb-switch id="disabled" name="disabled" label="Disabled" checked></sb-switch>
  <sb-switch id="off" name="off" label="Off"></sb-switch>
  <zz-text id="holder"><label>Name on card <input name="ccname" autocomplete="cc-name"></label></zz-text>
  <sb-input id="number" name="cardnumber"></sb-input>
  <sb-input id="month" name="expmonth"></sb-input>
  <sb-input id="year" name="expyear"></sb-input>
  <sb-input id="note" name="note"></sb-input>
  <sb-combobox id="city" name="city"></sb-combobox>
  <sb-radio-group id="plan" name="plan" value="a" aria-label="Plan">
    <sb-radio value="a">A</sb-radio><sb-radio value="b">B</sb-radio>
  </sb-radio-group>
  <button>Pay</button>
</form>`;

interface Reading {
  readonly entries: Record<string, string>;
  /** What each switch shows. */
  readonly shown: Record<string, boolean>;
  /** What each text field shows. */
  readonly text: Record<string, string>;
  /** `checked` or `value` of each element. */
  readonly values: Record<string, boolean | string>;
}

let server: Server;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-form-restore-'));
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
  server = createServer((req, res) => {
    const script = req.url === '/bundle.js';
    res.setHeader('content-type', script ? 'text/javascript' : 'text/html');
    if (script) res.end(code);
    else if (req.url === '/away') res.end('<!doctype html><title>away</title>');
    else res.end(`${page}<script type="module" src="/bundle.js"></script>`);
  });
  const { promise, resolve: listening } = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', listening);
  await promise;
}, scaled(60_000));

afterAll(() => {
  server?.close();
});

const open = async (browser: Browser): Promise<Page> => {
  const tab = await (await browser.newContext()).newPage();
  // Autofill needs a secure context, which `localhost` is.
  await tab.goto(`http://localhost:${(server.address() as AddressInfo).port}/`);
  await tab.waitForFunction('window.ready');
  return tab;
};
const read = async (tab: Page): Promise<Reading> =>
  (await tab.evaluate('window.read()')) as Reading;

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

describe.each(engines)('Back to a page with form controls in %s', (name, type) => {
  let browser: Browser | undefined;
  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  it(
    'shows, reads and submits what the user left',
    async () => {
      const tab = await open(browser!);
      for (const id of ['authored', 'rendered', 'disabled', 'off']) {
        await tab.click(`#${id} :is(input, button)`);
      }
      await tab.evaluate(() => {
        (document.getElementById('disabled') as HTMLInputElement).disabled = true;
      });
      await tab.fill('#holder input', 'Ada');
      await tab.fill('#note input', 'typed');
      await tab.click('#city input');
      await tab.click('#city [role="option"]:nth-child(2)');
      await tab.click('sb-radio[value="b"]');
      const left = await read(tab);
      expect(left.values).toMatchObject({
        authored: false,
        disabled: false,
        off: true,
        plan: 'b',
        rendered: false,
      });
      expect(left.entries).toMatchObject({
        ccname: 'Ada',
        city: 'ber',
        note: 'typed',
        off: 'on',
        plan: 'b',
      });

      await tab.goto(`http://localhost:${(server.address() as AddressInfo).port}/away`);
      await tab.goBack();
      await tab.waitForFunction('window.ready');
      const back = await read(tab);
      // The browser restores what the author wrote; the elements read it.
      expect(back.values).toMatchObject({ authored: false, holder: 'Ada' });
      expect(back.entries).toMatchObject({ ccname: 'Ada' });
      // Whatever came back, an element shows, reads and submits the same.
      for (const [id, shown] of Object.entries({ ...back.shown, note: back.text.note })) {
        expect(back.values[id]).toBe(shown);
        if (typeof shown === 'boolean') expect(back.entries[id]).toBe(shown ? 'on' : undefined);
        else expect(back.entries[id]).toBe(shown);
      }
      // Firefox gives an element the state of another one when controls were rendered since it was
      // stored. The element drops that, and shows its default.
      if (name === 'firefox') return;
      expect(back).toEqual(left);
    },
    scaled(30_000)
  );
});

describe('autofill in chromium', () => {
  let browser: Browser | undefined;
  beforeAll(async () => {
    // The headless shell that Playwright runs by default has no autofill.
    browser = await chromium.launch({ channel: 'chromium' });
  }, scaled(60_000));
  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  it(
    'fills an authored and a rendered field, whose elements read and submit the text',
    async () => {
      const tab = await open(browser!);
      const session = await tab.context().newCDPSession(tab);
      const { root } = await session.send('DOM.getDocument');
      const { nodeId } = await session.send('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: '#number input',
      });
      const { node } = await session.send('DOM.describeNode', { nodeId });
      const card = {
        cvc: '123',
        expiryMonth: '12',
        expiryYear: '2030',
        name: 'Ada Lovelace',
        number: '4111111111111111',
      };
      // The browser looks for forms a moment after the page changed.
      await expect
        .poll(
          async () => {
            await session
              .send('Autofill.trigger', { card, fieldId: node.backendNodeId })
              .catch(() => {});
            return tab.locator('input:autofill').count();
          },
          { timeout: scaled(10_000) }
        )
        .toBe(4);
      const { entries, text, values } = await read(tab);
      expect(values).toMatchObject({
        holder: card.name,
        month: '12',
        number: card.number,
        year: '2030',
      });
      expect(text).toMatchObject({
        holder: card.name,
        month: '12',
        number: card.number,
        year: '2030',
      });
      expect(entries).toMatchObject({
        cardnumber: card.number,
        ccname: card.name,
        expmonth: '12',
        expyear: '2030',
      });
      await tab.context().close();
    },
    scaled(30_000)
  );
});
