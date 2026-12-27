// @vitest-environment node
//
// The store under a strict Content-Security-Policy, in real browsers. A worker started from a URL
// runs under the policy of its own response, so the policy is set there.
import { chromium, firefox, webkit, type Page } from '@playwright/test';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Harness, OpenOptions } from './__fixtures__/data-dir/page.js';
import { browserSuite, serveStorePage } from './test/store-browser.js';
import { scaledTimeout as scaled } from './test/timeout-scale.js';
import { WasmBlockedError } from './wasm-blocked.js';

// In the page: the functions given to `evaluate` run there.
declare const harness: Harness;
declare const csp: { channel: BroadcastChannel; seen: string[] };

const STRICT = "script-src 'self'";
const WASM_ALLOWED = "script-src 'self' 'wasm-unsafe-eval'";

// Runs in the worker before any module of the store. It breaks the policy once at the start and once
// for each message, and posts the script behind every violation the worker sees: the first shows
// that the listener works, and one asked for after the boot arrives behind any the boot caused.
const PROLOGUE = `const channel = new BroadcastChannel('csp');
const violate = () => { try { new Function(''); } catch {} };
self.addEventListener('securitypolicyviolation', (event) => channel.postMessage(event.sourceFile));
channel.onmessage = violate;
violate();
`;

let policies: Record<string, string> = {};

const origin = serveStorePage({
  edit(files) {
    files.set('/store-worker.js', files.get('/worker.js') ?? '');
    files.set('/prologue.js', PROLOGUE);
    files.set('/worker.js', "import './prologue.js';\nimport './store-worker.js';\n");
  },
  policy: (path) => policies[path],
});

/** Boots a store in `page`: `'ready'`, or what `createStore` rejected with. */
const boot = (page: Page, options: OpenOptions) =>
  page.evaluate(
    (opts) =>
      harness.open(opts).then(
        () => 'ready',
        ({ failure, message, name }: WasmBlockedError) => ({ failure, message, name })
      ),
    options
  );

describe.each([
  { type: chromium, reportsViolations: true },
  { type: firefox, reportsViolations: true },
  // WebKit sends no violation event to a worker for a blocked `eval`.
  { type: webkit, reportsViolations: false },
])('the store under a Content-Security-Policy', ({ type, reportsViolations }) => {
  const suite = browserSuite(type, origin);
  const engine = type.name();

  beforeEach(() => {
    policies = {};
  });

  describe(`that blocks WebAssembly in the worker, in ${engine}`, () => {
    const { failure, message, name } = new WasmBlockedError();
    const BLOCKED = { failure, message, name };
    // `createStore` rejects with another error once this has passed.
    const bootTimeoutMs = 2000;

    beforeEach(() => {
      policies = { '/worker.js': STRICT };
    });

    it('rejects with WasmBlockedError in the leader tab and in a follower', async () => {
      const leader = await suite.tab();
      const follower = await suite.tab();
      const options: OpenOptions = { bootTimeoutMs, dataDir: 'idb://notes' };
      expect(await boot(leader, options)).toEqual(BLOCKED);
      expect(await boot(follower, options)).toEqual(BLOCKED);
    });

    it('rejects with it when the worker drives the core itself', async () => {
      const page = await suite.tab();
      expect(await boot(page, { bootTimeoutMs, dataDir: 'memory://', single: true })).toEqual(
        BLOCKED
      );
    });
  });

  it.each(['memory://', 'idb://notes'])(
    `boots %s with 'wasm-unsafe-eval' alone and breaks no policy, in ${engine}`,
    async (dataDir) => {
      policies = { '/worker.js': WASM_ALLOWED };
      const page = await suite.tab();
      await page.evaluate(() => {
        const seen: string[] = [];
        const channel = new BroadcastChannel('csp');
        channel.onmessage = (e: MessageEvent<string>) => seen.push(e.data);
        Object.assign(globalThis, { csp: { channel, seen } });
      });
      expect(await boot(page, { bootTimeoutMs: scaled(60_000), dataDir })).toBe('ready');
      if (!reportsViolations) return;

      const seen = () => page.evaluate(() => csp.seen);
      const deliberate = `${origin()}/prologue.js`;
      await page.evaluate(() => csp.channel.postMessage('violate'));
      await expect
        .poll(async () => (await seen()).filter((source) => source === deliberate).length)
        .toBe(2);
      expect(await seen()).toEqual([deliberate, deliberate]);
    },
    scaled(90_000)
  );

  it(
    `is not held to the page's policy, in ${engine}`,
    async () => {
      policies = { '/': STRICT };
      const page = await suite.tab();
      expect(await boot(page, { bootTimeoutMs: scaled(60_000), dataDir: 'memory://' })).toBe(
        'ready'
      );
    },
    scaled(90_000)
  );
});
