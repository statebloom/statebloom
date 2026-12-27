// The reference consumer in real browsers: two tabs, each with a store worker, one store core between
// them, and the app's server behind HTTP. No test reaches past the page.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createFakeBookmarkServer, type FakeBookmarkServer } from './fake-server';
import type { App } from './page';

declare module 'vitest' {
  // Set by the root `vitest.config.ts`.
  interface ProvidedContext {
    timeoutScale: number;
  }
}

declare const app: App; // in the page: the functions given to `evaluate` run there

const scaled = (ms: number): number => ms * inject('timeoutScale');
const source = (name: string): string => fileURLToPath(new URL(name, import.meta.url));
const TYPES: Record<string, string> = { js: 'text/javascript', wasm: 'application/wasm' };
const B1 = '33333333-3333-4333-8333-333333333333';
const USER = 'user-a';

let origin = '';
let http: Server | undefined;
let bookmarks: FakeBookmarkServer;
/** The credentials of each write the server received. */
const tokens: unknown[] = [];
let isServerDown = false;

async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return JSON.parse(text) as Record<string, unknown>;
}

beforeAll(async () => {
  const built = await build({
    build: {
      minify: false,
      rollupOptions: {
        input: { page: source('page.ts'), worker: source('store.worker.ts') },
        output: { entryFileNames: '[name].js' },
      },
      target: 'esnext',
      write: false,
    },
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: source('.'),
  });
  const files = new Map<string, string | Uint8Array>();
  for (const result of [built].flat()) {
    for (const file of 'output' in result ? result.output : []) {
      files.set(`/${file.fileName}`, file.type === 'chunk' ? file.code : file.source);
    }
  }
  http = createServer((req, res) => {
    void (async () => {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      const file = files.get(path);
      if (path === '/') {
        res.setHeader('content-type', 'text/html');
        res.end(
          '<!doctype html><title>Marks</title><script type="module" src="/page.js"></script>'
        );
      } else if (file !== undefined) {
        res.setHeader('content-type', TYPES[path.split('.').at(-1) ?? ''] ?? 'application/wasm');
        res.end(file);
      } else if (req.method === 'GET') {
        res.end(JSON.stringify(bookmarks.rows()));
      } else {
        tokens.push(req.headers.authorization);
        if (isServerDown) {
          req.destroy();
          return;
        }
        const method = req.method === 'PATCH' ? 'PATCH' : 'POST';
        const answer = await bookmarks.send({ body: await bodyOf(req), method, path });
        res.statusCode = answer.status;
        res.end(JSON.stringify(answer.body));
      }
    })();
  });
  const { promise, resolve } = Promise.withResolvers<void>();
  http.listen(0, '127.0.0.1', resolve);
  await promise;
  origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
}, scaled(60_000));

afterAll(() => {
  http?.close();
});

describe.each([chromium, firefox, webkit])('two tabs of the reference consumer', (type) => {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  beforeAll(async () => {
    browser = await type.launch({ timeout: scaled(30_000) });
  }, scaled(60_000));
  afterAll(() => browser?.close(), scaled(30_000));
  beforeEach(async () => {
    bookmarks = createFakeBookmarkServer();
    tokens.length = 0;
    isServerDown = false;
    context = await browser?.newContext();
  });
  afterEach(() => context?.close(), scaled(30_000));

  async function tab(token: string, userId = USER): Promise<Page> {
    if (context === undefined) throw new Error(`${type.name()} did not launch`);
    const page = await context.newPage();
    await page.goto(origin);
    await page.waitForFunction(() => 'app' in globalThis);
    await page.evaluate(([user, given]) => app.open(user, given), [userId, token] as const);
    return page;
  }
  const poll = <T>(page: Page, read: () => T) =>
    expect.poll(() => page.evaluate(read), { timeout: scaled(15_000) });
  const titles = () => app.shown().bookmarks.map((it) => `${it.title}${it.optimistic ? '*' : ''}`);
  const conflicts = () => app.shown().conflicts.map((it) => it.serverTitle);

  it(
    `share one store and follow its writes, answers and conflicts, in ${type.name()}`,
    async () => {
      const a = await tab('token of a');
      const b = await tab('token of b');
      await poll(a, () => app.isLeader()).toBe(true);
      expect(await b.evaluate(() => app.isLeader())).toBe(false);

      // Written in the tab that follows, sent by the one that leads, shown in both.
      await b.evaluate((id) => app.create(id, 'Kernel docs'), B1);
      await poll(a, titles).toEqual(['Kernel docs*']);
      await poll(b, titles).toEqual(['Kernel docs*']);
      await expect.poll(() => bookmarks.head(B1)?.rev, { timeout: scaled(15_000) }).toBe(1);
      expect(tokens).toEqual(['Bearer token of a']);
      await a.evaluate(() => app.sync());
      await poll(a, titles).toEqual(['Kernel docs']);
      await poll(b, titles).toEqual(['Kernel docs']);

      // Someone else renames it, and this user's rename, made on the old row, loses. The refusal is the
      // server's: no tab asks for the row or the conflict again.
      bookmarks.rename(B1, 'Kernel guide');
      await b.evaluate((id) => app.rename(id, 'My docs', 1), B1);
      await poll(a, conflicts).toEqual(['Kernel guide']);
      await poll(b, conflicts).toEqual(['Kernel guide']);
      await poll(b, titles).toEqual(['Kernel docs']);

      // The tab that led closes with a write the server never got. The other one leads, and sends it
      // with the credentials its own page gave at the start. The page does nothing for it.
      await a.evaluate(() => app.sync());
      await poll(b, titles).toEqual(['Kernel guide']);
      isServerDown = true;
      tokens.length = 0;
      await b.evaluate((id) => app.rename(id, 'My guide', 2), B1);
      await poll(b, titles).toEqual(['My guide*']);
      await expect.poll(() => tokens.length, { timeout: scaled(15_000) }).toBeGreaterThan(0);
      expect(new Set(tokens)).toEqual(new Set(['Bearer token of a']));
      isServerDown = false;
      tokens.length = 0;
      await a.evaluate(() => app.close());
      await poll(b, () => app.isLeader()).toBe(true);
      await expect.poll(() => bookmarks.head(B1)?.rev, { timeout: scaled(15_000) }).toBe(3);
      expect(tokens).toEqual(['Bearer token of b']);
      await b.evaluate(() => app.sync());
      await poll(b, titles).toEqual(['My guide']);
      expect(await b.evaluate(() => app.errors())).toEqual([]);

      // Signing out leaves nothing for the next user.
      await b.evaluate(() => app.signOut());
      const c = await tab('token of c', 'user-b');
      expect(await c.evaluate(titles)).toEqual([]);
    },
    scaled(120_000)
  );
});
