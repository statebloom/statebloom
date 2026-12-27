// @vitest-environment node
//
// The store under the policies of `@statebloom/view/content-security-policy`, in real browsers. A
// worker started from a URL runs under the policy of its own response, so the page's needs no
// `'wasm-unsafe-eval'`.
import { chromium, firefox, webkit, type Page } from '@playwright/test';
import {
  STORE_WORKER_POLICY,
  type ContentSecurityPolicy,
} from '@statebloom/view/content-security-policy';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Harness, OpenOptions } from './__fixtures__/data-dir/page.js';
import { browserSuite, serveStorePage } from './test/store-browser.js';
import { scaledTimeout as scaled } from './test/timeout-scale.js';
import { WasmBlockedError } from './wasm-blocked.js';

// In the page: the functions given to `evaluate` run there.
declare const harness: Harness;
declare const csp: { channel: BroadcastChannel; seen: string[] };

// Runs in the worker before any module of the store. It breaks the policy once at the start and once
// for each message, and posts the script behind every violation the worker sees: the first shows
// that the listener works, and one asked for after the boot arrives behind any the boot caused.
const PROLOGUE = `const channel = new BroadcastChannel('csp');
const violate = () => { try { new Function(''); } catch {} };
self.addEventListener('securitypolicyviolation', (event) => channel.postMessage(event.sourceFile));
channel.onmessage = violate;
violate();
`;

let workerPolicy: ContentSecurityPolicy = STORE_WORKER_POLICY;

const served = serveStorePage({
  // The prologue's, and WebAssembly where a test blocks it.
  deliberate: (violation) => /prologue\.js|wasm-eval/.test(violation),
  edit(files) {
    files['/store-worker.js'] = files['/worker.js'] ?? '';
    files['/prologue.js'] = PROLOGUE;
    files['/worker.js'] = "import './prologue.js';\nimport './store-worker.js';\n";
  },
  workerPolicy: () => workerPolicy,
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

describe.each([chromium, firefox, webkit])('the store under a Content-Security-Policy', (type) => {
  const suite = browserSuite(type, served);
  const engine = type.name();

  beforeEach(() => {
    workerPolicy = STORE_WORKER_POLICY;
  });

  describe(`that blocks WebAssembly in the worker, in ${engine}`, () => {
    const { failure, message, name } = new WasmBlockedError();
    const BLOCKED = { failure, message, name };
    // `createStore` rejects with another error once this has passed.
    const bootTimeoutMs = 2000;

    beforeEach(() => {
      workerPolicy = { ...STORE_WORKER_POLICY, 'script-src': ["'self'"] };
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
    `boots %s with 'wasm-unsafe-eval' in the worker's policy alone and breaks neither, in ${engine}`,
    async (dataDir) => {
      const page = await suite.tab();
      await page.evaluate(() => {
        const seen: string[] = [];
        const channel = new BroadcastChannel('csp');
        channel.onmessage = (e: MessageEvent<string>) => seen.push(e.data);
        Object.assign(globalThis, { csp: { channel, seen } });
      });
      expect(await boot(page, { bootTimeoutMs: scaled(60_000), dataDir })).toBe('ready');

      const seen = () => page.evaluate(() => csp.seen);
      const deliberate = `${served().url}prologue.js`;
      await page.evaluate(() => csp.channel.postMessage('violate'));
      await expect
        .poll(async () => (await seen()).filter((source) => source === deliberate).length)
        .toBe(2);
      expect(await seen()).toEqual([deliberate, deliberate]);
    },
    scaled(90_000)
  );
});
