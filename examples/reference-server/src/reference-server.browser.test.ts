// The reference consumer in two tabs against the server as a process of its own: a write, a conflict, and
// the writes made while the server was killed.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { buildApp, contentTypeOf } from 'reference-consumer/dist/build-app.js';
import type { App } from 'reference-consumer/dist/page.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

declare const app: App; // in the page: the functions given to `evaluate` run there

const scaled = (ms: number): number => ms * inject('timeoutScale');
const WORKSPACE = '11111111-1111-4111-8111-111111111111';
const B1 = '33333333-3333-4333-8333-333333333333';
const B2 = '44444444-4444-4444-8444-444444444444';

let pages: Server;
let pageOrigin = '';
let folder = '';
let api = '';
let running: ChildProcess | undefined;

/** A port that was free a moment ago, for a server that has to come back at the same address. */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
}

async function startServer(): Promise<void> {
  const child = spawn(process.execPath, [fileURLToPath(new URL('main.ts', import.meta.url))], {
    env: {
      ...process.env,
      ALLOW_ORIGIN: pageOrigin,
      DATABASE: path.join(folder, 'bookmarks.sqlite'),
      PORT: new URL(api).port,
      TOKENS: JSON.stringify({ a: [WORKSPACE], b: [WORKSPACE] }),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  running = child;
  const [line] = (await Promise.race([once(child.stdout, 'data'), once(child, 'exit')])) as [
    unknown,
  ];
  expect(String(line)).toContain(`listening on ${api}`);
}

/** Ends it as a crash does. */
async function killServer(): Promise<void> {
  const child = running;
  running = undefined;
  if (child === undefined || child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGKILL');
  await exited;
}

beforeAll(async () => {
  const files = await buildApp();
  pages = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    const file = files.get(pathname);
    res.statusCode = file === undefined ? 404 : 200;
    res.setHeader('content-type', contentTypeOf(pathname));
    res.end(file);
  }).listen(0, '127.0.0.1');
  await once(pages, 'listening');
  pageOrigin = `http://127.0.0.1:${(pages.address() as AddressInfo).port}`;
}, scaled(60_000));

afterAll(() => {
  pages.close();
});

describe.each([chromium, firefox, webkit])('two tabs against the reference server', (type) => {
  let browser: Browser | undefined;
  beforeAll(async () => {
    browser = await type.launch({ timeout: scaled(30_000) });
  }, scaled(60_000));
  afterAll(() => browser?.close(), scaled(30_000));
  beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'reference-server-'));
    api = `http://127.0.0.1:${await freePort()}`;
    await startServer();
  });
  afterEach(async () => {
    await killServer();
    // SQLite's three files by name; `rmdir` then fails on anything else.
    for (const suffix of ['', '-wal', '-shm']) {
      await rm(path.join(folder, `bookmarks.sqlite${suffix}`), { force: true });
    }
    await rmdir(folder);
  });

  async function tab(token: string): Promise<Page> {
    if (browser === undefined) throw new Error(`${type.name()} did not launch`);
    const page = await browser.newPage();
    await page.goto(pageOrigin);
    await page.waitForFunction(() => 'app' in globalThis);
    await page.evaluate(([given, at]) => app.open(`user ${given}`, given, at), [
      token,
      api,
    ] as const);
    return page;
  }
  /** The titles a tab shows, each with a `*` while the server has not confirmed it. */
  const shows = (page: Page) =>
    expect.poll(
      () =>
        page.evaluate(() =>
          app
            .shown()
            .map((it) => `${it.title}${it.optimistic ? '*' : ''}`)
            .sort()
        ),
      { timeout: scaled(20_000) }
    );

  it(
    `share a write, settle a conflict and send what was written while it was down, in ${type.name()}`,
    async () => {
      const a = await tab('a');
      const b = await tab('b');

      await a.evaluate((id) => app.create(id, 'Kernel docs'), B1);
      for (const page of [a, b]) await shows(page).toEqual(['Kernel docs']);

      // Both rename the row they see. The feed brings the first rename to the other tab, which had made
      // its own on the old row.
      await a.evaluate((id) => app.rename(id, 'Kernel guide', 1), B1);
      await shows(b).toEqual(['Kernel guide']);
      await b.evaluate((id) => app.rename(id, 'My docs', 1), B1);
      const notice = b.locator('[data-conflict-id]');
      await notice.waitFor({ timeout: scaled(20_000) });
      expect(await notice.textContent()).toContain('My docs');
      await shows(b).toEqual(['Kernel guide']);
      await b.getByRole('button', { name: 'Keep mine' }).click();
      for (const page of [a, b]) await shows(page).toEqual(['My docs']);
      expect(await notice.count()).toBe(0);

      await killServer();
      await a.evaluate((id) => app.rename(id, 'Our docs', 3), B1);
      await a.evaluate((id) => app.create(id, 'Written offline'), B2);
      await shows(a).toEqual(['Our docs*', 'Written offline*']);
      await shows(b).toEqual(['My docs']);

      await startServer();
      for (const page of [a, b]) {
        await shows(page).toEqual(['Our docs', 'Written offline']);
        expect(await page.evaluate(() => app.errors())).toEqual([]);
      }
    },
    scaled(120_000)
  );
});
