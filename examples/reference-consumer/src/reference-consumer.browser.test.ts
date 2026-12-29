// The reference consumer in real browsers: two tabs, each with a store of its own in its worker,
// and the app's server behind HTTP between them. No test reaches past the page.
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

  async function tab(token: string): Promise<Page> {
    if (context === undefined) throw new Error(`${type.name()} did not launch`);
    const page = await context.newPage();
    await page.goto(origin);
    await page.waitForFunction(() => 'app' in globalThis);
    await page.evaluate(([user, given]) => app.open(user, given), [USER, token] as const);
    return page;
  }
  const poll = <T>(page: Page, read: () => T) =>
    expect.poll(() => page.evaluate(read), { timeout: scaled(15_000) });
  const titles = () => app.shown().map((it) => `${it.title}${it.optimistic ? '*' : ''}`);
  const listedConflicts = () =>
    [...document.querySelectorAll<HTMLElement>('[data-conflict-id]')].map(
      (it) => it.dataset['conflictId']
    );
  /** What the conflict notice shows, one text for each conflict. */
  const conflicts = () =>
    [...document.querySelectorAll('[data-conflict-id]')].map((it) =>
      [...it.querySelectorAll('dt, dd')]
        .map((line) => line.textContent.replaceAll(/\s+/g, ' ').trim())
        .join(', ')
    );

  it(
    `have a store each, and a write in one reaches the other through the server, in ${type.name()}`,
    async () => {
      const a = await tab('token of a');
      const b = await tab('token of b');

      // Each tab sends its own writes. The other one shows them once its feed brings them.
      await b.evaluate((id) => app.create(id, 'Kernel docs'), B1);
      await poll(b, titles).toEqual(['Kernel docs*']);
      await expect.poll(() => bookmarks.head(B1)?.rev, { timeout: scaled(15_000) }).toBe(1);
      expect(tokens).toEqual(['Bearer token of b']);
      expect(await a.evaluate(titles)).toEqual([]);
      for (const page of [a, b]) {
        await page.evaluate(() => app.sync());
        await poll(page, titles).toEqual(['Kernel docs']);
      }

      // Someone else renames it, and this user's rename, made on the old row, loses. The page that made
      // it gets the conflict without asking.
      bookmarks.rename(B1, 'Kernel guide');
      await b.evaluate((id) => app.rename(id, 'My docs', 1), B1);
      await poll(b, conflicts).toEqual(['title, Yours: My docs, On the server: Kernel guide']);
      await poll(b, titles).toEqual(['Kernel docs']);
      expect(await a.evaluate(conflicts)).toEqual([]);
      await b.getByRole('button', { name: 'Use theirs' }).click();
      await poll(b, conflicts).toEqual([]);

      // One tab closes with a write the server never took. The write is gone, and the other tab goes on.
      await a.evaluate(() => app.sync());
      expired = 'Bearer token of a';
      tokens.length = 0;
      await a.evaluate((id) => app.rename(id, 'My guide', 2), B1);
      await poll(a, titles).toEqual(['My guide*']);
      await expect.poll(() => tokens.length, { timeout: scaled(15_000) }).toBeGreaterThan(0);
      await a.evaluate(() => app.close());
      await b.evaluate(() => app.sync());
      await poll(b, titles).toEqual(['Kernel guide']);
      await b.evaluate((id) => app.rename(id, 'Our guide', 2), B1);
      await expect.poll(() => bookmarks.head(B1)?.rev, { timeout: scaled(15_000) }).toBe(3);
      expect(bookmarks.head(B1)?.record.title).toBe('Our guide');
      expect(await b.evaluate(() => app.errors())).toEqual([]);
    },
    scaled(120_000)
  );

  it(
    `settle a conflict by writing it again at the server's revision, once, in ${type.name()}`,
    async () => {
      const page = await tab('token');
      await page.evaluate((id) => app.create(id, 'Kernel docs'), B1);
      await expect.poll(() => bookmarks.head(B1)?.rev, { timeout: scaled(15_000) }).toBe(1);
      await page.evaluate(() => app.sync());
      bookmarks.rename(B1, 'Kernel guide');
      await page.evaluate((id) => app.rename(id, 'My docs', 1), B1);
      await poll(page, conflicts).toEqual(['title, Yours: My docs, On the server: Kernel guide']);

      // Somebody is faster once more: the change written again is a conflict of its own.
      const first = await page.evaluate(listedConflicts);
      bookmarks.rename(B1, 'Kernel manual');
      let received = bookmarks.received().length;
      await page.getByRole('button', { name: 'Keep mine' }).press('Enter');
      await poll(page, conflicts).toEqual(['title, Yours: My docs, On the server: Kernel manual']);
      expect(bookmarks.received()).toHaveLength(received + 1);
      const second = await page.evaluate(listedConflicts);
      expect(second).toHaveLength(1);
      expect(second).not.toEqual(first);

      received += 1;
      await page.getByRole('button', { name: 'Keep mine' }).press('Enter');
      await poll(page, conflicts).toEqual([]);
      await expect.poll(() => bookmarks.head(B1)?.record.title).toBe('My docs');
      expect(bookmarks.head(B1)?.rev).toBe(4); // written on top of the server's 3
      expect(bookmarks.received()).toHaveLength(received + 1);
      expect(await page.evaluate(() => app.errors())).toEqual([]);
    },
    scaled(90_000)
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
              requestAnimationFrame(() =>
                resolve(document.querySelector('output')?.textContent ?? null)
              );
              void app.rename(id, 'My docs', 1);
            });
          }),
        B1
      );
      expect(JSON.parse(painted ?? '')).toMatchObject([{ optimistic: true, title: 'My docs' }]);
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
