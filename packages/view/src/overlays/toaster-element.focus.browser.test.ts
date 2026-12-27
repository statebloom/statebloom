// @vitest-environment node
//
// `<sb-toaster>` keyboard focus, observed with real key presses in real browser engines: F6 moves focus
// into the stack and back, a dismissed toast hands focus to the next toast and then to where focus came
// from, and inside a modal dialog focus never leaves the dialog. jsdom has no focus order, inertness or
// top layer, so only a real engine shows these. The toaster, the toast bus and the overlay are bundled
// by Vite and served from a loopback origin.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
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
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const path = (name: string): string => JSON.stringify(resolve(here, name));

// `LONG` keeps a success toast on screen for the whole test: only toasts that stay until dismissed
// (errors, toasts with an action) or a long duration are used, so no timer decides the outcome.
const entry = `
import { defineToaster } from ${path('toaster-element.ts')};
import { toast } from ${path('toast.ts')};
import { defineOverlay } from ${path('overlay-element.ts')};
defineToaster();
defineOverlay();
const LONG = 600000;
window.raise = {
  error: (message) => toast.error(message),
  success: (message) => toast.success(message, { duration: LONG }),
  undo: (message) => toast.success(message, { action: { label: 'Undo', onClick: () => { window.undone = true; } } }),
};
window.openModal = () => {
  const overlay = document.createElement('sb-overlay');
  const field = document.createElement('input');
  field.id = 'field';
  Object.assign(overlay, { body: field, heading: 'Rename', open: true });
  overlay.addEventListener('overlay-close', () => overlay.remove());
  document.body.append(overlay);
};
window.ready = true;
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>toaster focus fixture</title>
<main id="main"><button id="trigger">Trigger</button><button id="other">Other</button></main>
<sb-toaster></sb-toaster>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-toaster-focus-')), 'entry.ts');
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
}, scaled(60_000));

afterAll(() => {
  server?.close();
});

interface Where {
  /** The focused element's id, or its tag name when it has none. */
  readonly at: string;
  readonly inDialog: boolean;
  /** The message of the toast holding focus, or `null` when focus is outside every toast. */
  readonly toast: string | null;
}

const where = (): Where => {
  const active = document.activeElement;
  const toastEl = active?.closest('[data-testid="toast"]') ?? null;
  return {
    at: active?.id || active?.tagName.toLowerCase() || 'none',
    toast: toastEl?.querySelector(':scope > span')?.textContent?.trim() ?? null,
    inDialog: active?.closest('dialog') != null,
  };
};

describe.each(engines)('sb-toaster keyboard focus in %s', (_name, type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await type.launch();
    context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    page = await context.newPage();
  }, scaled(60_000));

  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  beforeEach(async () => {
    const { port } = server.address() as AddressInfo;
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  }, scaled(30_000));

  const raise = (kind: 'error' | 'success' | 'undo', message: string) =>
    page.evaluate(
      ([k, m]) =>
        (globalThis as unknown as { raise: Record<string, (message: string) => number> }).raise[k]!(
          m
        ),
      [kind, message] as const
    );
  const focusOn = (id: string) => page.evaluate((i) => document.getElementById(i)!.focus(), id);
  const now = () => page.evaluate(where);

  it('F6 moves focus to the newest toast and F6 or Escape moves it back', async () => {
    await focusOn('trigger');
    await raise('error', 'Could not save');
    await raise('success', 'Saved');

    await page.keyboard.press('F6');
    expect(await now()).toMatchObject({ toast: 'Saved' });
    await page.keyboard.press('F6');
    expect(await now()).toMatchObject({ at: 'trigger', toast: null });

    await focusOn('other');
    await page.keyboard.press('F6');
    expect(await now()).toMatchObject({ toast: 'Saved' });
    await page.keyboard.press('Escape');
    expect(await now()).toMatchObject({ at: 'other', toast: null });
  });

  it('leaves F6 to the browser while no toast is shown', async () => {
    await focusOn('trigger');
    // A synthetic key event, because a real F6 may move focus to the browser's own chrome.
    const f6 = () =>
      page.evaluate(() => {
        const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'F6' });
        document.activeElement!.dispatchEvent(event);
        return event.defaultPrevented;
      });
    expect(await f6()).toBe(false);
    expect(await now()).toMatchObject({ at: 'trigger' });

    await raise('error', 'Could not save');
    expect(await f6()).toBe(true);
    expect(await now()).toMatchObject({ toast: 'Could not save' });

    await page.keyboard.press('Enter'); // dismisses the only toast, focus returns to the trigger
    expect(await now()).toMatchObject({ at: 'trigger', toast: null });
    expect(await f6()).toBe(false);
  });

  it('dismissing a toast moves focus to the next toast, then back to where focus was', async () => {
    await focusOn('trigger');
    await raise('error', 'Could not save');
    await raise('success', 'Saved');
    await page.keyboard.press('F6');
    expect(await now()).toMatchObject({ toast: 'Saved' });

    await page.keyboard.press('Enter'); // the dismiss button of "Saved"
    expect(await now()).toMatchObject({ toast: 'Could not save' });
    await page.keyboard.press('Enter');
    expect(await now()).toMatchObject({ at: 'trigger', toast: null });
  });

  it('actioning a toast also hands focus on, and the action runs once', async () => {
    await focusOn('other');
    await raise('undo', 'Archived');
    await page.keyboard.press('F6');
    expect(await now()).toMatchObject({ toast: 'Archived' });
    await page.keyboard.press('Enter'); // the Undo button is the first button
    expect(await page.evaluate(() => (globalThis as { undone?: boolean }).undone)).toBe(true);
    expect(await now()).toMatchObject({ at: 'other', toast: null });
  });

  it('focus that reached a toast without F6 still returns to its origin', async () => {
    await focusOn('other');
    await raise('error', 'Could not save');
    await page.evaluate(() =>
      document.querySelector<HTMLButtonElement>('[data-testid="toast"] button')!.focus()
    );
    await page.keyboard.press('Enter');
    expect(await now()).toMatchObject({ at: 'other', toast: null });
  });

  it('falls back to the main landmark when the origin is gone', async () => {
    await focusOn('other');
    await page.keyboard.press('F6'); // no toast yet: not handled
    await raise('error', 'Could not save');
    await page.keyboard.press('F6');
    expect(await now()).toMatchObject({ toast: 'Could not save' });
    await page.evaluate(() => document.getElementById('other')!.remove());
    await page.keyboard.press('Enter');
    expect(await now()).toMatchObject({ at: 'main', toast: null });
  });

  describe('inside a modal dialog', () => {
    beforeEach(async () => {
      await page.evaluate(() => (globalThis as unknown as { openModal(): void }).openModal());
      await page.waitForFunction(() => document.querySelector('dialog[open]') !== null);
      await focusOn('field');
    });

    it('F6, dismissing and Escape keep focus in the dialog', async () => {
      await raise('error', 'Could not save');
      await raise('success', 'Saved');
      expect(
        await page.evaluate(() =>
          document.querySelector('dialog')!.contains(document.querySelector('sb-toaster'))
        )
      ).toBe(true);

      await page.keyboard.press('F6');
      expect(await now()).toMatchObject({ inDialog: true, toast: 'Saved' });
      await page.keyboard.press('Escape'); // leaves the stack, does not close the dialog
      expect(await now()).toMatchObject({ at: 'field', inDialog: true, toast: null });
      expect(await page.evaluate(() => document.querySelector('dialog')!.open)).toBe(true);

      await page.keyboard.press('F6');
      await page.keyboard.press('Enter');
      expect(await now()).toMatchObject({ inDialog: true, toast: 'Could not save' });
      await page.keyboard.press('Enter');
      expect(await now()).toMatchObject({ at: 'field', inDialog: true, toast: null });
    });

    it('never moves focus out to an element behind the dialog', async () => {
      await raise('error', 'Could not save');
      // Focus came from `#other`, which the modal made inert: it is not a place to return to.
      await page.evaluate(() => {
        const toastButton = document.querySelector<HTMLButtonElement>(
          '[data-testid="toast"] button'
        )!;
        document.getElementById('other')!.focus();
        toastButton.focus();
      });
      await page.keyboard.press('Enter');
      expect(await now()).toMatchObject({ inDialog: true });
      expect((await now()).at).not.toBe('body');
    });
  });
});
