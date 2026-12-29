// @vitest-environment node
//
// Passwords, one-time codes and card numbers after a real Back navigation, in a profile on disk. A plain
// field on each page has to come back, which proves that the browser restored the page; in Chromium its
// text also has to reach the session files before their content says anything about a secret.
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type BrowserContext,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const local = (file: string): string => JSON.stringify(resolve(here, file));
// The temporary entry file cannot resolve a bare specifier.
const { resolve: resolvePackage } = createRequire(import.meta.url);

const TOKENS = [
  'current-password',
  'new-password',
  'one-time-code',
  'cc-number',
  'cc-csc',
  'section-login current-password',
];

interface Secret {
  readonly name: string;
  /** What the user types: made up, and long enough to be found in a file only if it was stored. */
  readonly text: string;
}

const secrets: Secret[] = [];
const secret = (name: string, text = `made-up-${secrets.length + 100}-secret`): string => {
  secrets.push({ name, text });
  return name;
};
/** A date nobody else writes. */
let day = 10;
const date = (): string => `1907-03-${(day += 1)}`;

const rendered = [
  `<sb-input name="${secret('password')}" label="Password" type="password"></sb-input>`,
  `<sb-input name="${secret('shown')}" label="Shown password" type="password"></sb-input>`,
  // Chromium matches fields without a name by their order, and the field above is a password again when it
  // puts their text back: this one would show that password.
  '<sb-input name="note" label="Note"></sb-input>',
  '<sb-input name="remark" label="Remark"></sb-input>',
  `<sb-otp-input name="${secret('otp', '7309154826')}" label="Code" length="10"></sb-otp-input>`,
  ...TOKENS.flatMap((token, index) => [
    `<sb-input name="${secret(`input-${index}`)}" label="Input" autocomplete="${token}"></sb-input>`,
    `<sb-textarea name="${secret(`area-${index}`)}" label="Area" autocomplete="${token}"></sb-textarea>`,
    `<sb-date-picker name="${secret(`date-${index}`, date())}" label="Date" text-entry autocomplete="${token}"></sb-date-picker>`,
  ]),
  `<sb-number-input name="${secret('number', '7309154830')}" label="Number" autocomplete="cc-csc"></sb-number-input>`,
  `<sb-date-picker name="${secret('range', `${date()}|${date()}`)}" label="Range" mode="range" text-entry autocomplete="cc-number"></sb-date-picker>`,
].join('');

/** The fields of a declarative form, one for each token and each kind that takes one. */
const declaredFields = (prefix: string, digits: string) => [
  ...TOKENS.map((autocomplete, index) => ({
    autocomplete,
    kind: 'input',
    label: 'Field',
    name: secret(`${prefix}-${index}`),
  })),
  {
    autocomplete: 'cc-csc',
    kind: 'textarea',
    label: 'Area',
    name: secret(`${prefix}-area`),
  },
  {
    autocomplete: 'cc-csc',
    formatOptions: { useGrouping: false },
    kind: 'number',
    label: 'Number',
    name: secret(`${prefix}-number`, digits),
  },
  {
    autocomplete: 'cc-number',
    kind: 'select',
    label: 'Card',
    name: secret(`${prefix}-select`),
    options: [
      { label: 'None', value: '' },
      { label: 'Saved card', value: secrets.at(-1)!.text },
    ],
  },
  { kind: 'input', label: 'Street', name: `${prefix}-street` },
];
const declared = {
  // Nothing submits these two: one is outside a form, the other has no name.
  alone: declaredFields('alone', '7309154827'),
  outer: declaredFields('outer', '7309154828'),
  unnamed: declaredFields('unnamed', '7309154829'),
};

const AUTHORED = 'made-up-authored';
const authored = `
  <sb-input><label>Card <input name="authored-input" autocomplete="cc-number"></label></sb-input>
  <sb-input><label>Card <input name="authored-off" autocomplete="off"></label></sb-input>
  <sb-input><label>Password <input name="authored-password" type="password"></label></sb-input>
  <sb-textarea><label>Code <textarea name="authored-area" autocomplete="one-time-code"></textarea></label></sb-textarea>`;

const page = (title: string, attributes: string): string => `<!doctype html><meta charset="utf-8">
<title>${title}</title>
<form id="control"><label>Plain <input name="plain"></label></form>
<form id="fields" ${attributes}>${rendered}${authored}
  <sb-declarative-form id="outer" name="declared"></sb-declarative-form>
  <sb-declarative-form id="unnamed"></sb-declarative-form>
</form>
<sb-declarative-form id="alone" name="alone"></sb-declarative-form>
<script type="module" src="/bundle.js"></script>`;

const entry = `
import { html, registerIcons } from ${JSON.stringify(resolvePackage('@statebloom/view'))};
import { defineDatePicker } from ${local('date-picker.ts')};
import { defineDeclarativeForm } from ${local('forms/declarative-form-element.ts')};
import { defineInput } from ${local('input.ts')};
import { defineOtpInput } from ${local('otp-input.ts')};
import { defineNumberInput } from ${local('number-input.ts')};
import { defineTextarea } from ${local('textarea.ts')};
registerIcons({ Calendar: html\`<svg viewBox="0 0 16 16"></svg>\` });
const declared = ${JSON.stringify(declared)};
defineDatePicker();
defineDeclarativeForm();
defineInput();
defineOtpInput();
defineNumberInput();
defineTextarea();
for (const field of document.querySelectorAll('sb-number-input')) field.formatOptions = { useGrouping: false };
for (const [id, fields] of Object.entries(declared)) {
  const form = document.getElementById(id);
  if (form === null) continue;
  Object.assign(form, {
    commit() {},
    fields,
    initialValues: Object.fromEntries(fields.map(({ name }) => [name, ''])),
    parse: (data) => ({ data, success: true }),
    submitLabel: 'Save',
  });
}
// A page kept alive in the back/forward cache has nothing to restore; this keeps it out.
addEventListener('unload', () => {});
// What each named field shows, and what the form around it submits.
window.read = () => Object.fromEntries(
  [...document.querySelectorAll('[name]:not(meta, sb-declarative-form)')].map((el) => {
    const name = el.getAttribute('name');
    const fields = el.matches('input, select, textarea')
      ? [el]
      : [...el.querySelectorAll('input, textarea')];
    const entries = [...new FormData(el.form)].filter(
      ([key]) => key === name || key === name + '-start' || key === name + '-end'
    );
    return [name, {
      shown: fields.map((field) => field.value).join('|'),
      submitted: entries.map(([, value]) => value).join('|'),
    }];
  })
);
window.submittedDraft = () => new FormData(document.getElementById('fields')).get('declared');
addEventListener('pageshow', () => { window.ready = true; });
`;

/** A page whose loading waits for the test, for typing before `pageshow`. */
const slowPage = page('slow', '').replace('<form id="control">', '<img src="/slow" alt="">$&');

let server: PolicyPage;
let finishLoading: (() => void) | undefined;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-secret-restore-'));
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
      '/open': page('open', ''),
      '/off': page('off', 'autocomplete="off"'),
      '/slow-page': slowPage,
      '/bundle.js': code,
      '/away': '<!doctype html><title>away</title>',
    },
    {
      handle: ({ pathname }, respond) => {
        if (pathname !== '/slow') return false;
        finishLoading = () => respond();
        return true;
      },
    }
  );
}, scaled(60_000));

afterAll(() => server?.close());

interface Field {
  readonly shown: string;
  readonly submitted: string;
}
const read = async (tab: Page): Promise<Record<string, Field>> =>
  (await tab.evaluate('window.read()')) as Record<string, Field>;

const AUTHORED_NAMES = [
  'authored-input',
  'authored-off',
  'authored-password',
  'authored-area',
] as const;
const STREETS = ['alone-street', 'outer-street', 'unnamed-street'];
const PLAIN = 'made-up-plain-text';
const STREET = 'Made-up Street';
const REMARK = 'made-up-remark';

/** Wait until the page has set a global. `waitForFunction` evaluates in the page, which its policy
 * refuses in Firefox. */
const until = (tab: Page, name: 'read' | 'ready') =>
  expect
    .poll(() => tab.evaluate(`window.${name} !== undefined`).catch(() => false), {
      timeout: scaled(10_000),
    })
    .toBe(true);

/** Type into every field as a user does. */
async function fillAll(tab: Page): Promise<void> {
  for (const { name, text } of secrets) {
    const fields = tab.locator(`[name="${name}"]`);
    const select = tab.locator(`select[name="${name}"]`);
    if ((await select.count()) > 0) {
      await select.selectOption(text);
      continue;
    }
    const inside = fields.locator('input, textarea');
    const targets = (await inside.count()) > 0 ? inside : fields;
    for (const [index, part] of text.split('|').entries()) {
      await targets.nth(index).fill(part);
      // A date is committed when the user leaves the field.
      await targets.nth(index).blur();
    }
  }
  // A show button: the text of the password is on screen when the user leaves.
  await tab.locator('sb-input[name="shown"]').evaluate((el) => el.setAttribute('type', 'text'));
  for (const name of AUTHORED_NAMES) await tab.fill(`[name="${name}"]`, `${AUTHORED}-${name}`);
  for (const name of STREETS) await tab.fill(`[name="${name}"] input`, STREET);
  await tab.fill('[name="remark"] input', REMARK);
  await tab.fill('[name="plain"]', PLAIN);
}

/** Leave the filled page, come back, and check that the browser restored it. */
async function leaveAndComeBack(tab: Page): Promise<Record<string, Field>> {
  await tab.evaluate(() => Object.assign(globalThis, { left: true }));
  await tab.goto(new URL('/away', tab.url()).href);
  await tab.goBack();
  await until(tab, 'ready');
  expect(await tab.evaluate('window.left')).toBeUndefined();
  await expect
    .poll(async () => (await read(tab)).plain, { timeout: scaled(5000) })
    .toEqual({ shown: PLAIN, submitted: PLAIN });
  return read(tab);
}

const filled = Object.fromEntries(
  secrets.map(({ name, text }) => [name, { shown: text, submitted: text }])
);
const emptied = Object.fromEntries(
  secrets.map(({ name }) => [
    name,
    { shown: name === 'range' ? '|' : '', submitted: name === 'range' ? '|' : '' },
  ])
);
const only = (fields: Record<string, Field>, names: readonly string[]) =>
  Object.fromEntries(names.map((name) => [name, fields[name]]));
const secretNames = secrets.map(({ name }) => name);

/** What each engine puts back into a control the author wrote. */
const AUTHORED_BACK: Record<string, Record<'off' | 'open', readonly string[]>> = {
  chromium: { off: [], open: ['authored-input', 'authored-area'] },
  firefox: { off: [], open: ['authored-input', 'authored-area'] },
  // Its `<input>` does not follow the attribute of the form. Its `<textarea>` does.
  webkit: { off: ['authored-input'], open: ['authored-input', 'authored-area'] },
};

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

/** Those of `texts` that Chromium's session files hold, in one of the two encodings it writes. */
function stored(profile: string, texts: readonly string[]): string[] {
  const sessions = join(profile, 'Default', 'Sessions');
  if (!existsSync(sessions)) return [];
  const files = readdirSync(sessions).flatMap((file) => {
    try {
      return [readFileSync(join(sessions, file))];
    } catch {
      // The browser removed or replaced it since it was listed.
      return [];
    }
  });
  return texts.filter((text) =>
    files.some((file) => file.includes(text) || file.includes(Buffer.from(text, 'utf16le')))
  );
}

describe.each(engines)('Back to secret fields in %s', (name, type) => {
  let profile: string;
  let context: BrowserContext | undefined;

  const launch = async (): Promise<Page> => {
    profile = mkdtempSync(join(tmpdir(), 'sb-secret-profile-'));
    // The headless shell that Playwright runs by default writes no session files.
    context = await type.launchPersistentContext(
      profile,
      name === 'chromium' ? { channel: 'chromium' } : {}
    );
    context.setDefaultTimeout(scaled(10_000));
    return context.pages()[0] ?? (await context.newPage());
  };
  const close = async (): Promise<void> => {
    await context?.close();
    context = undefined;
  };
  const visit = async (tab: Page, path: string): Promise<void> => {
    await tab.goto(new URL(path, server.url).href, { waitUntil: 'commit' });
    await until(tab, 'read');
  };

  it.each(['open', 'off'] as const)(
    'leaves every rendered secret empty and an authored one to the browser (form: %s)',
    async (kind) => {
      const tab = await launch();
      try {
        await visit(tab, `/${kind}`);
        await until(tab, 'ready');
        await fillAll(tab);
        const left = await read(tab);
        expect(only(left, secretNames)).toEqual(filled);
        // The outer form submits the whole draft, its secrets included.
        const draft = Object.fromEntries(
          secrets
            .filter((field) => field.name.startsWith('outer-'))
            .map((field) => [field.name, field.text])
        );
        expect(JSON.parse((await tab.evaluate('window.submittedDraft()')) as string)).toEqual({
          ...draft,
          'outer-street': STREET,
        });

        const back = await leaveAndComeBack(tab);
        expect(only(back, secretNames)).toEqual(emptied);
        expect(back.note).toEqual({ shown: '', submitted: '' });
        // The element takes its own state back. Firefox may hand it the state of another one.
        const remark = name !== 'firefox' && kind === 'open' ? REMARK : '';
        expect(back.remark).toEqual({ shown: remark, submitted: remark });
        expect(await tab.evaluate('window.submittedDraft()')).not.toContain('secret');
        // The other fields of a declarative form with secrets come back with its own state.
        expect(back['alone-street']).toEqual({ shown: STREET, submitted: STREET });
        const refilled = AUTHORED_BACK[name]![kind];
        expect(only(back, AUTHORED_NAMES)).toEqual(
          Object.fromEntries(
            AUTHORED_NAMES.map((field) => {
              const text = refilled.includes(field) ? `${AUTHORED}-${field}` : '';
              return [field, { shown: text, submitted: text }];
            })
          )
        );

        if (name !== 'chromium') return;
        // The browser writes the files a moment after the page changed.
        await expect
          .poll(() => stored(profile, [PLAIN]), { timeout: scaled(20_000) })
          .toEqual([PLAIN]);
        await close();
        expect(stored(profile, [PLAIN])).toEqual([PLAIN]);
        const texts = secrets.flatMap(({ text }) => text.split('|'));
        const found = stored(profile, texts);
        if (kind === 'off') {
          expect(found).toEqual([]);
          return;
        }
        // Without the attribute the submission values are there, except those nothing submits.
        expect(found).toContain('7309154826');
        const unsent = secrets.filter((field) => /^(?:alone|unnamed)-/.test(field.name));
        expect(found.filter((text) => unsent.some((field) => field.text === text))).toEqual([]);
      } finally {
        await close();
        rmSync(profile, { force: true, recursive: true });
      }
    },
    scaled(120_000)
  );

  it(
    'keeps what the user typed before the page finished loading',
    async () => {
      const tab = await launch();
      try {
        await visit(tab, '/slow-page');
        const typed = { 'input-3': '4000', otp: '730915', 'date-3': '1907-0' };
        for (const [field, text] of Object.entries(typed)) {
          await tab.locator(`[name="${field}"] input`).pressSequentially(text);
        }
        expect(await tab.evaluate('window.ready')).toBeUndefined();
        await expect.poll(() => finishLoading).toBeDefined();
        finishLoading!();
        await until(tab, 'ready');
        const now = await read(tab);
        for (const [field, text] of Object.entries(typed)) expect(now[field]!.shown).toBe(text);
      } finally {
        finishLoading = undefined;
        await close();
        rmSync(profile, { force: true, recursive: true });
      }
    },
    scaled(60_000)
  );
});
