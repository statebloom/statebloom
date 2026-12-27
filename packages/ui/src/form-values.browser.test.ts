// @vitest-environment node
//
// What a `<form>` submits for `<sb-checkbox>` and `<sb-switch>` over a series of clicks, writes and resets,
// in real browser engines. What every control has in common is in `form-control.conformance.test.ts`.
// The element sources are bundled by Vite and served from a loopback origin.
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
  type BrowserContext,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const checkboxPath = resolve(here, 'checkbox.ts');
const switchPath = resolve(here, 'switch.ts');
type Pairs = readonly (readonly [string, string])[];

const toggles = [
  { role: 'checkbox', tag: 'sb-checkbox' },
  { role: 'switch', tag: 'sb-switch' },
].flatMap(({ role, tag }) => [false, true].map((initial) => ({ initial, role, tag })));

const entry = `
import { defineCheckbox } from ${JSON.stringify(checkboxPath)};
import { defineSwitch } from ${JSON.stringify(switchPath)};
defineCheckbox();
defineSwitch();
window.reset = (id) => document.getElementById('form-' + id).reset();
window.entries = (formId) => [...new FormData(document.getElementById(formId))].map(([k, v]) => [k, String(v)]);
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>form values fixture</title>
${toggles
  .map(
    ({ initial, tag }) =>
      `<form id="form-${tag}-${initial}"><${tag} id="${tag}-${initial}" name="choice" label="Toggle" required${initial ? ' checked' : ''}></${tag}></form>`
  )
  .join('\n')}
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-form-values-'));
  try {
    const entryFile = join(dir, 'entry.ts');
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
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

let server: Server;
let code: string;

beforeAll(async () => {
  code = await bundle();
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(code);
    } else {
      res.setHeader('content-type', 'text/html');
      res.end(fixture);
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
}, 60_000);

afterAll(() => {
  server?.close();
});

describe.each(engines)('form element FormData in %s', (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext();
    page = await context.newPage();
    const { port } = server.address() as AddressInfo;
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  }, scaled(60_000));

  // Close the page, then the context, then the browser, each independent of the others so a
  // browser that failed to launch (or a close that throws) cannot leave the process running.
  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  // The fixture's `window.entries` reads `new FormData(form)`; its result is plain JSON.
  const entries = async (formId: string): Promise<Pairs> =>
    (await page.evaluate(`window.entries(${JSON.stringify(formId)})`)) as Pairs;

  it.each(toggles)(
    '$tag keeps the choice made from checked=$initial until it is written or reset',
    async ({ initial, role, tag }) => {
      const id = `${tag}-${initial}`;
      const chosen = !initial;
      const control = page.locator(`#${id} [role=${role}]`);
      const set = (options: object): Promise<void> =>
        page.evaluate(
          ([target, values]) => void Object.assign(document.getElementById(target)!, values),
          [id, options] as const
        );
      const reset = (): Promise<unknown> => page.evaluate(`window.reset(${JSON.stringify(id)})`);
      /** What is submitted and whether the form is valid, then what the control shows. */
      const expectState = async (
        checked: boolean,
        token = 'on',
        disabled = false
      ): Promise<void> => {
        const submitted = checked && !disabled ? [['choice', token]] : [];
        expect(await entries(`form-${id}`)).toEqual(submitted);
        expect(
          await page.evaluate(
            (form) => (document.getElementById(form) as HTMLFormElement).checkValidity(),
            `form-${id}`
          )
        ).toBe(checked || disabled);
        expect(await control.getAttribute('aria-checked')).toBe(String(checked));
      };

      await expectState(initial);
      await control.click();
      await expectState(chosen);
      await set({ disabled: true });
      await expectState(chosen, 'on', true);
      await set({ disabled: false });
      await expectState(chosen);
      await control.focus();
      await set({ value: 'yes' });
      await expectState(chosen, 'yes');
      expect(await control.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
      await reset();
      await expectState(initial, 'yes');
      await set({ checked: chosen });
      await expectState(chosen, 'yes');
      await reset();
      await expectState(initial, 'yes');
      await set({ defaultChecked: chosen });
      await expectState(chosen, 'yes');
    }
  );
});
