// @vitest-environment node
//
// What a `<form>` posts and validates at the moment `<sb-date-picker>` calls `onChange`, in real
// browser engines: `new FormData(form)`, `form.checkValidity()` and a synchronous `requestSubmit()`
// from inside the callback. The element source is bundled by Vite and served from a loopback origin;
// the gestures are real Playwright input.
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
const datePickerPath = resolve(here, 'date-picker.ts');
// The temporary entry file cannot resolve a bare specifier, so the runtime is named by path.
const viewPath = createRequire(import.meta.url).resolve('@statebloom/view');

const entry = `
import { html, registerIcons } from ${JSON.stringify(viewPath)};
import { defineDatePicker } from ${JSON.stringify(datePickerPath)};
registerIcons({
  ArrowLeft: { directional: true, fragment: html\`<path d="M15 18l-6-6 6-6" />\` },
  ArrowRight: { directional: true, fragment: html\`<path d="M9 18l6-6-6-6" />\` },
  Calendar: html\`<rect x="3" y="4" width="18" height="18" rx="2" />\`,
});
defineDatePicker();
window.mount = (mode) => {
  const form = document.createElement('form');
  const el = document.createElement('sb-date-picker');
  Object.assign(el, { label: 'Date', locale: 'en-US', name: 'due', textEntry: true });
  Object.assign(
    el,
    mode === 'single'
      ? { defaultValue: '2026-06-10' }
      : {
          defaultValue: ['2026-06-10', '2026-06-20'],
          mode: 'range',
          presets: [{ label: 'First week', range: ['2026-06-01', '2026-06-07'] }],
        }
  );
  form.append(el);
  document.body.replaceChildren(form);
  const read = () => [...new FormData(form)].map(([k, v]) => [k, String(v)]);
  let submitted = null;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitted = read();
  });
  window.seen = [];
  el.addEventListener('change', () => {
    const posted = read();
    const valid = form.checkValidity();
    submitted = null;
    form.requestSubmit();
    window.seen.push({ arg: el.value, posted, valid, submitted });
  });
};
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>date picker form values</title>
<body><script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-date-form-values-'));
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

type Mode = 'range' | 'single';

interface Route {
  readonly act: (page: Page) => Promise<void>;
  readonly end?: string;
  readonly mode: Mode;
  readonly name: string;
  /** The committed single date, or range start; `''` for a clear. */
  readonly value: string;
}

const openDialog = (page: Page): Promise<void> => page.click('[data-dp-trigger]');
const typeDate = async (page: Page, text: string): Promise<void> => {
  await page.fill('[data-dp-input]', text);
  await page.press('[data-dp-input]', 'Enter');
};
const typeRange = async (page: Page, start: string, end: string): Promise<void> => {
  await page.fill('[data-dp-input-start]', start);
  await page.fill('[data-dp-input-end]', end);
  await page.press('[data-dp-input-end]', 'Enter');
};

const routes: readonly Route[] = [
  {
    act: (page) => typeDate(page, '2026-06-20'),
    mode: 'single',
    name: 'typed date',
    value: '2026-06-20',
  },
  { act: (page) => typeDate(page, ''), mode: 'single', name: 'typed empty field', value: '' },
  {
    act: async (page) => {
      await openDialog(page);
      await page.click('[data-date="2026-06-15"]');
    },
    mode: 'single',
    name: 'calendar day',
    value: '2026-06-15',
  },
  {
    act: async (page) => {
      await openDialog(page);
      await page.click('[data-dp-clear]');
    },
    mode: 'single',
    name: 'Clear button',
    value: '',
  },
  {
    act: (page) => typeRange(page, '2026-07-01', '2026-07-05'),
    end: '2026-07-05',
    mode: 'range',
    name: 'typed pair',
    value: '2026-07-01',
  },
  {
    // Both fields are filled before either commits: leaving one emptied field commits nothing.
    act: (page) => typeRange(page, '', ''),
    end: '',
    mode: 'range',
    name: 'typed empty fields',
    value: '',
  },
  {
    act: async (page) => {
      await openDialog(page);
      await page.click('[data-date="2026-06-15"]');
      await page.click('[data-date="2026-06-18"]');
    },
    end: '2026-06-18',
    mode: 'range',
    name: 'two day picks',
    value: '2026-06-15',
  },
  {
    act: async (page) => {
      await openDialog(page);
      await page.click('[data-dp-preset]');
    },
    end: '2026-06-07',
    mode: 'range',
    name: 'preset',
    value: '2026-06-01',
  },
  {
    act: async (page) => {
      await openDialog(page);
      await page.click('[data-dp-clear]');
    },
    end: '',
    mode: 'range',
    name: 'Clear button',
    value: '',
  },
];

/** The one `change` a route makes: the form already posts the reported value, is valid, and a
 * submit from inside the listener sends it. */
function expected({ end = '', mode, value }: Route): unknown[] {
  const posted =
    mode === 'single'
      ? [['due', value]]
      : [
          ['due-start', value],
          ['due-end', end],
        ];
  const arg = mode === 'single' ? value : [value, end];
  return [{ arg, posted, submitted: posted, valid: true }];
}

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

let server: Server;

beforeAll(async () => {
  const code = await bundle();
  server = createServer((req, res) => {
    const script = req.url === '/bundle.js';
    res.setHeader('content-type', script ? 'text/javascript' : 'text/html');
    res.end(script ? code : fixture);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
}, scaled(60_000));

afterAll(() => {
  server?.close();
});

describe.each(engines)(
  'sb-date-picker form state inside a change listener in %s',
  (_name, type) => {
    let browser: Browser | undefined;
    let page: Page;

    beforeAll(async () => {
      browser = await type.launch();
      page = await browser.newPage();
      const { port } = server.address() as AddressInfo;
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
    }, scaled(60_000));

    afterAll(async () => {
      await browser?.close().catch(() => undefined);
    }, scaled(30_000));

    // The deadline is generous because the routes share a page: a test that ran out of time on a slow
    // machine would leave its last click pending, to land in the next one.
    it.each(routes)('$mode: $name', { timeout: scaled(30_000) }, async (route) => {
      await page.evaluate(`window.mount(${JSON.stringify(route.mode)})`);
      // A refused entry first, so the commit also has a validity verdict to retract. It is not a
      // commit: nothing is reported.
      const field = route.mode === 'single' ? '[data-dp-input]' : '[data-dp-input-start]';
      await page.fill(field, '2026-02-31');
      await page.press(field, 'Enter');
      expect(await page.evaluate('window.seen')).toEqual([]);
      await route.act(page);
      expect(await page.evaluate('window.seen')).toEqual(expected(route));
    });
  }
);
