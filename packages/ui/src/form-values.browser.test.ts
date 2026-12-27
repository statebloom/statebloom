// @vitest-environment node
//
// What a `<form>` submits for `<sb-date-picker>`, `<sb-slider>`, `<sb-checkbox>` and `<sb-switch>`,
// read from `new FormData(form)` in real browser engines. Each host submits through `ElementInternals`; jsdom's `attachInternals()` has
// no `setFormValue`, so only a real engine shows which entries the platform builds from the host's
// `name` attribute and the `FormData` a range hands it. The element sources are bundled by Vite and
// served from a loopback origin.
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
  type BrowserContext,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const datePickerPath = resolve(here, 'date-picker.ts');
const sliderPath = resolve(here, 'slider.ts');
const checkboxPath = resolve(here, 'checkbox.ts');
const switchPath = resolve(here, 'switch.ts');
// The temporary entry file cannot resolve a bare specifier, so the runtime the elements import is
// named by path; it resolves to the same module the element sources load, so one icon registry.
const viewPath = createRequire(import.meta.url).resolve('@statebloom/view');

type Pairs = readonly (readonly [string, string])[];

interface NamingCase {
  /** `configuration.name` on the first configuration. */
  readonly configName?: string;
  /** `configuration.name` on a configuration pushed after `hostNameLater` is applied. */
  readonly configNameLater?: string;
  /** `configuration.disabled`. */
  readonly disabled?: boolean;
  /** A date picker with no committed value (a slider always has one, so it skips this case). */
  readonly empty?: boolean;
  /** The control sits in a `<fieldset disabled>`. */
  readonly fieldset?: boolean;
  /** The `name` attribute set on the host element before the first configuration, if any. */
  readonly hostName?: string;
  /** The `name` attribute set on the host element after the first configuration; `null` removes it. */
  readonly hostNameLater?: string | null;
  readonly id: string;
}

const namingCases: readonly NamingCase[] = [
  { configName: 'cfg', id: 'config-only' },
  { hostName: 'host', id: 'host-only' },
  { configName: 'same', hostName: 'same', id: 'both-same' },
  { configName: 'cfg', hostName: 'host', id: 'both-different' },
  { id: 'neither' },
  { configName: 'cfg', empty: true, id: 'empty' },
  { configName: 'cfg', disabled: true, hostName: 'host', id: 'disabled' },
  { configName: 'cfg', fieldset: true, hostName: 'host', id: 'fieldset-disabled' },
  { configName: 'cfg', hostName: '', id: 'host-name-empty' },
  { configName: 'cfg', hostNameLater: 'host', id: 'host-name-added' },
  { configName: 'cfg', hostName: 'host', hostNameLater: null, id: 'host-name-removed' },
  { configName: 'cfg', configNameLater: 'cfg2', id: 'config-name-changed' },
  {
    configName: 'same',
    configNameLater: 'cfg2',
    hostNameLater: 'same',
    id: 'host-name-kept-over-config-change',
  },
];

const toggleCases = [
  { initial: false, role: 'checkbox', tag: 'sb-checkbox' },
  { initial: true, role: 'checkbox', tag: 'sb-checkbox' },
] as const;

/** What a toggle shows, reports and contributes to its form. */
interface ToggleReading {
  readonly changes: number;
  readonly checked: string | null;
  readonly dirty: boolean;
  readonly dirtyState: boolean;
  readonly entries: Pairs;
  readonly valid: boolean;
}

const kinds = ['date', 'date-range', 'slider', 'slider-range'] as const;
type Kind = (typeof kinds)[number];

/** The cases a kind runs: a slider always holds a value, so it has no empty case. */
const casesOf = (kind: Kind): readonly NamingCase[] =>
  kind.startsWith('slider') ? namingCases.filter((c) => c.empty !== true) : namingCases;

const entry = `
import { html, registerIcons } from ${JSON.stringify(viewPath)};
import { defineDatePicker } from ${JSON.stringify(datePickerPath)};
import { defineSlider } from ${JSON.stringify(sliderPath)};
import { defineCheckbox } from ${JSON.stringify(checkboxPath)};
import { defineSwitch } from ${JSON.stringify(switchPath)};
// The date picker renders these icons; a host registers its own catalog at boot.
registerIcons({
  ArrowLeft: { directional: true, fragment: html\`<path d="M15 18l-6-6 6-6" />\` },
  ArrowRight: { directional: true, fragment: html\`<path d="M9 18l6-6-6-6" />\` },
  Calendar: html\`<rect x="3" y="4" width="18" height="18" rx="2" />\`,
});
defineDatePicker();
defineSlider();
defineCheckbox();
defineSwitch();
const toggles = new Map();
const addToggle = (id, config) => {
  const el = document.getElementById(id);
  const state = { changes: 0 };
  const base = { label: id, name: 'choice', required: true, onChange: () => { state.changes += 1; }, ...config };
  state.push = (patch) => { el.configuration = { ...base, ...patch }; };
  state.push({});
  toggles.set(id, state);
};
for (const c of ${JSON.stringify(toggleCases)}) addToggle('toggle-' + c.tag + '-' + c.initial, { checked: c.initial });
addToggle('toggle-mixed', { checked: false, indeterminate: true });
window.push = (id, patch) => toggles.get(id).push(patch);
window.reset = (id) => document.getElementById('form-' + id).reset();
window.read = (id) => {
  const el = document.getElementById(id);
  const form = document.getElementById('form-' + id);
  return {
    changes: toggles.get(id).changes,
    checked: el.querySelector('button').getAttribute('aria-checked'),
    dirty: el.isDirty,
    dirtyState: el.hasCustomState('dirty'),
    entries: window.entries('form-' + id),
    valid: form.checkValidity(),
  };
};
const cases = ${JSON.stringify(namingCases)};
const configFor = (kind, c, name) => {
  const named = name === undefined ? {} : { name };
  const disabled = c.disabled === true ? { disabled: true } : {};
  switch (kind) {
    case 'date':
      return { label: c.id, locale: 'en-US', value: c.empty === true ? '' : '2026-06-10', ...named, ...disabled };
    case 'date-range':
      return {
        label: c.id,
        locale: 'en-US',
        mode: 'range',
        value: c.empty === true ? null : { end: '2026-06-20', start: '2026-06-10' },
        ...named,
        ...disabled,
      };
    case 'slider':
      return { label: c.id, value: 20, ...named, ...disabled };
    default:
      return { label: c.id, value: [20, 60], ...named, ...disabled };
  }
};
for (const kind of ${JSON.stringify(kinds)}) {
  for (const c of cases) {
    const el = document.getElementById(kind + '-' + c.id);
    if (el === null) continue;
    if (c.hostName !== undefined) el.setAttribute('name', c.hostName);
    el.configuration = configFor(kind, c, c.configName);
    if (c.hostNameLater === null) el.removeAttribute('name');
    else if (c.hostNameLater !== undefined) el.setAttribute('name', c.hostNameLater);
    if (c.configNameLater !== undefined) el.configuration = configFor(kind, c, c.configNameLater);
  }
}
window.entries = (formId) => [...new FormData(document.getElementById(formId))].map(([k, v]) => [k, String(v)]);
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>form values fixture</title>
${kinds
  .flatMap((kind) =>
    casesOf(kind).map((c) => {
      const tag = kind.startsWith('date') ? 'sb-date-picker' : 'sb-slider';
      const control = `<${tag} id="${kind}-${c.id}"></${tag}>`;
      const body = c.fieldset === true ? `<fieldset disabled>${control}</fieldset>` : control;
      return `<form id="form-${kind}-${c.id}">${body}</form>`;
    })
  )
  .join('\n')}
${toggleCases
  .map(
    (c) =>
      `<form id="form-toggle-${c.tag}-${c.initial}"><${c.tag} id="toggle-${c.tag}-${c.initial}"></${c.tag}></form>`
  )
  .join('\n')}
${[false, true]
  .map(
    (initial) =>
      `<form id="form-switch-${initial}"><sb-switch id="switch-${initial}" name="choice" label="Switch" required${initial ? ' checked' : ''}></sb-switch></form>`
  )
  .join('\n')}
<form id="form-toggle-mixed"><sb-checkbox id="toggle-mixed"></sb-checkbox></form>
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

/** Every `[name, value]` pair a case submits. The host is the only submitter: under its own
 * non-empty `name` when it has one, else under `configuration.name`. An empty host `name` makes the
 * platform skip the host, so it does not count as a host name. A range submits two raw entries, as
 * two native fields would; a disabled control submits nothing. */
const expected = (kind: Kind, c: NamingCase): Pairs => {
  if (c.disabled === true || c.fieldset === true) return [];
  const host = c.hostNameLater === undefined ? c.hostName : (c.hostNameLater ?? undefined);
  const name = host !== undefined && host !== '' ? host : (c.configNameLater ?? c.configName ?? '');
  if (name === '') return [];
  const empty = c.empty === true;
  switch (kind) {
    case 'date':
      return [[name, empty ? '' : '2026-06-10']];
    case 'date-range':
      return [
        [`${name}-start`, empty ? '' : '2026-06-10'],
        [`${name}-end`, empty ? '' : '2026-06-20'],
      ];
    case 'slider':
      return [[name, '20']];
    case 'slider-range':
      return [
        [`${name}-lower`, '20'],
        [`${name}-upper`, '60'],
      ];
  }
};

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

  describe.each(kinds)('%s', (kind) => {
    it.each(casesOf(kind))(
      'submits raw strings once, from the host, under its name when it has one: $id',
      async (c) => {
        expect(await entries(`form-${kind}-${c.id}`)).toEqual(expected(kind, c));
      }
    );
  });

  const push = (id: string, patch: object): Promise<unknown> =>
    page.evaluate(`window.push(${JSON.stringify(id)}, ${JSON.stringify(patch)})`);
  const read = async (id: string): Promise<ToggleReading> =>
    (await page.evaluate(`window.read(${JSON.stringify(id)})`)) as ToggleReading;

  /** The reading of a required toggle that shows `checked` and submits `token` when on. */
  const reading = (
    checked: boolean,
    {
      changes = 1,
      dirty = true,
      disabled = false,
      token = 'on',
    }: { changes?: number; dirty?: boolean; disabled?: boolean; token?: string } = {}
  ): ToggleReading => ({
    changes,
    checked: String(checked),
    dirty,
    dirtyState: dirty,
    entries: checked && !disabled ? [['choice', token]] : [],
    valid: checked || disabled,
  });

  it.each(toggleCases)(
    '$tag keeps the choice made from checked=$initial across disabled and value pushes',
    async ({ initial, role, tag }) => {
      const id = `toggle-${tag}-${initial}`;
      const chosen = !initial;
      const control = page.locator(`#${id} [role=${role}]`);
      expect(await read(id)).toEqual(reading(initial, { changes: 0, dirty: false }));

      await control.click();
      expect(await read(id)).toEqual(reading(chosen));

      await push(id, { disabled: true });
      expect(await read(id)).toEqual(reading(chosen, { disabled: true }));
      await push(id, {});
      expect(await read(id)).toEqual(reading(chosen));

      await control.focus();
      await push(id, { value: 'yes' });
      expect(await read(id)).toEqual(reading(chosen, { token: 'yes' }));
      expect(await control.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);

      await page.evaluate(`window.reset(${JSON.stringify(id)})`);
      expect(await read(id)).toEqual(reading(initial, { dirty: false, token: 'yes' }));

      // A host-driven `checked` change replaces both the state and the reset default.
      await push(id, { checked: chosen });
      expect(await read(id)).toEqual(reading(chosen, { dirty: false }));
      await page.evaluate(`window.reset(${JSON.stringify(id)})`);
      expect(await read(id)).toEqual(reading(chosen, { dirty: false }));
    }
  );

  it.each([false, true])(
    'sb-switch keeps the choice made from checked=%s until it is written or reset',
    async (initial) => {
      const id = `switch-${initial}`;
      const chosen = !initial;
      const control = page.locator(`#${id} [role=switch]`);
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

  it('sb-checkbox keeps the choice that resolved `indeterminate` across a disabled push', async () => {
    await page.click('#toggle-mixed [role=checkbox]');
    await push('toggle-mixed', { disabled: true });
    await push('toggle-mixed', {});
    expect(await read('toggle-mixed')).toEqual(reading(true));
    await page.evaluate(`window.reset('toggle-mixed')`);
    expect(await read('toggle-mixed')).toEqual({
      ...reading(false, { dirty: false }),
      checked: 'mixed',
    });
  });
});
