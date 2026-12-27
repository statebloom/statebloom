// The reference consumer in real browsers: two tabs, each with a store worker, one store core between
// them, and the app's server behind HTTP. No test reaches past the page.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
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
/** The credentials of each write the server received, in order. */
const tokens: unknown[] = [];
/**
 * Credentials the server answers with 401, which leaves the write queued. An answer, because a browser
 * sends a request again by itself when its connection drops.
 */
let expired: string | undefined;
/** Gets the request a worker waits for: ending it lets the worker go on. */
let workerBlocked = Promise.withResolvers<ServerResponse>();

// Runs in every worker before the app's own code. A message on the channel stops the worker in a
// synchronous request, which the server answers when the test says so.
const PROLOGUE = `new BroadcastChannel('block').onmessage = () => {
  const request = new XMLHttpRequest();
  request.open('GET', '/blocked', false);
  request.send();
};`;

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
  files.set('/app-worker.js', files.get('/worker.js') ?? '');
  files.set('/prologue.js', PROLOGUE);
  files.set('/worker.js', "import './prologue.js';\nimport './app-worker.js';\n");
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
      } else if (path === '/blocked') {
        workerBlocked.resolve(res);
      } else if (req.method === 'GET') {
        res.end(JSON.stringify(bookmarks.rows()));
      } else {
        tokens.push(req.headers.authorization);
        const body = await bodyOf(req);
        const method = req.method === 'PATCH' ? 'PATCH' : 'POST';
        const answer =
          req.headers.authorization === expired
            ? { body: {}, status: 401 }
            : await bookmarks.send({ body, method, path });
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
    expired = undefined;
    workerBlocked = Promise.withResolvers();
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

      // The tab that led closes with a write the server never took. The other one leads, and sends it
      // with the credentials its own page gave at the start. The page does nothing for it.
      await a.evaluate(() => app.sync());
      await poll(b, titles).toEqual(['Kernel guide']);
      expired = 'Bearer token of a';
      tokens.length = 0;
      await b.evaluate((id) => app.rename(id, 'My guide', 2), B1);
      await poll(b, titles).toEqual(['My guide*']);
      await expect.poll(() => tokens.length, { timeout: scaled(15_000) }).toBeGreaterThan(0);
      expect(new Set(tokens)).toEqual(new Set(['Bearer token of a']));
      expect(bookmarks.head(B1)?.rev).toBe(2);
      await a.evaluate(() => app.close());
      await poll(b, () => app.isLeader()).toBe(true);
      await expect.poll(() => bookmarks.head(B1)?.rev, { timeout: scaled(15_000) }).toBe(3);
      // Sent once by the tab that leads now, and not again by the one that closed.
      expect(tokens.indexOf('Bearer token of b')).toBe(tokens.length - 1);
      await b.evaluate(() => app.sync());
      await poll(b, titles).toEqual(['My guide']);
      expect(await b.evaluate(() => app.errors())).toEqual([]);

      // Signing out leaves nothing for the next user.
      await b.evaluate(() => app.signOut());
      expect(await b.evaluate(() => app.stores())).toEqual([]);
      const c = await tab('token of c', 'user-b');
      expect(await c.evaluate(titles)).toEqual([]);
    },
    scaled(120_000)
  );

  it(
    `paint a write in the frame it is made in while the worker is blocked, in ${type.name()}`,
    async () => {
      const page = await tab('token');
      await page.evaluate((id) => app.create(id, 'Kernel docs'), B1);
      await expect.poll(() => bookmarks.head(B1)?.rev, { timeout: scaled(15_000) }).toBe(1);
      await page.evaluate(() => app.sync());
      await poll(page, titles).toEqual(['Kernel docs']);

      await page.evaluate(() => new BroadcastChannel('block').postMessage('now'));
      const release = await workerBlocked.promise;
      const painted = await page.evaluate(
        (id) =>
          new Promise<string | null>((resolve) => {
            requestAnimationFrame(() => {
              // Asked for before the write, so it runs ahead of whatever the write asks of the next frame:
              // it reads what this frame has painted.
              requestAnimationFrame(() => resolve(document.body.textContent));
              void app.rename(id, 'My docs', 1);
            });
          }),
        B1
      );
      expect(JSON.parse(painted ?? '')).toMatchObject({
        bookmarks: [{ optimistic: true, title: 'My docs' }],
      });
      expect(release.writableEnded).toBe(false); // the worker is still waiting

      release.end();
      await expect.poll(() => bookmarks.head(B1)?.rev, { timeout: scaled(15_000) }).toBe(2);
      await page.evaluate(() => app.sync());
      await poll(page, titles).toEqual(['My docs']);
      // The old title never came back in between.
      const history = await page.evaluate(() => app.history());
      const first = history.findIndex((state) => state.includes('My docs'));
      expect(history.slice(first).filter((state) => state.includes('Kernel docs'))).toEqual([]);
      expect(await page.evaluate(() => app.errors())).toEqual([]);
    },
    scaled(90_000)
  );
});
