// @vitest-environment node
// The snapshot of a page in Chromium, through the plugin and the built `@statebloom/view`: over the endpoint, and by the
// import that the docs give to a tool in the page.
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { statebloomDefineViewHmr } from './vite-statebloom-hmr.js';

const VIEW = path.resolve(import.meta.dirname, '../../view');
const COUNTER = `import { defineView, html, signal } from '@statebloom/view';
import { installRuntimeProfiler } from '@statebloom/view/dev';
installRuntimeProfiler();
defineView({
  tag: 'my-counter',
  state: () => signal(0, { name: 'count' }),
  template: (count) => html\`<button @click=\${() => count.set(count() + 1)}>\${count()}</button>\`,
});
`;

interface Reply {
  readonly error?: string;
  readonly page?: string;
  readonly snapshot?: {
    readonly renders: ReadonlyArray<{ count: number; name: string }>;
    readonly signals: ReadonlyArray<{ name?: string }>;
    readonly version: number;
  };
}

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

// Vite bundles an installed package and serves a linked one, as a workspace has it, from its own files.
describe.each(['installed', 'linked'])('with an %s @statebloom/view', (kind) => {
  let app: string;
  let server: ViteDevServer;
  let origin: string;

  /** The endpoint's answer, asked as a browser does for a page or as a program does for JSON. */
  async function ask(query = '', accept = 'application/json'): Promise<Reply & { status: number }> {
    const response = await fetch(`${origin}/base/__statebloom/snapshot${query}`, {
      headers: { accept },
    });
    return { ...((await response.json()) as Reply), status: response.status };
  }

  beforeAll(async () => {
    app = realpathSync(mkdtempSync(path.join(tmpdir(), 'sb-snapshot-')));
    mkdirSync(path.join(app, 'src'));
    const view = path.join(app, 'node_modules/@statebloom/view');
    if (kind === 'linked') {
      mkdirSync(path.dirname(view), { recursive: true });
      symlinkSync(VIEW, view);
    } else {
      mkdirSync(view, { recursive: true });
      for (const part of ['package.json', 'dist']) {
        cpSync(path.join(VIEW, part), path.join(view, part), { recursive: true });
      }
      symlinkSync(path.join(VIEW, 'node_modules'), path.join(view, 'node_modules'));
    }
    writeFileSync(path.join(app, 'package.json'), '{"type":"module"}');
    writeFileSync(path.join(app, 'src/counter.ts'), COUNTER);
    writeFileSync(
      path.join(app, 'index.html'),
      '<!doctype html><title>x</title><my-counter></my-counter><script type="module" src="/src/counter.ts"></script>'
    );
    server = await createServer({
      base: '/base/',
      configFile: false,
      logLevel: 'silent',
      plugins: [statebloomDefineViewHmr()],
      root: app,
      server: { fs: { allow: [app, path.resolve(VIEW, '../..')] }, host: '127.0.0.1', port: 0 },
    });
    await server.listen();
    ({ origin } = new URL(server.resolvedUrls!.local[0]!));
  });

  afterAll(async () => {
    await server?.close();
    rmSync(app, { force: true, recursive: true });
  });

  it('answers with the snapshot of the open page, and says so when there is none', async () => {
    expect(await ask()).toEqual({ error: expect.stringContaining('No page'), status: 504 });

    const page = await browser.newPage();
    await page.goto(`${origin}/base/some/path`);
    await page.getByRole('button', { name: '0' }).click();
    await page.getByRole('button', { name: '1' }).waitFor();

    const { page: answeredBy, snapshot, status } = await ask('', 'text/html,*/*');
    expect(status).toBe(200);
    expect(answeredBy).toBe('/base/some/path');
    expect(snapshot?.version).toBe(1);
    expect(snapshot?.renders).toMatchObject([{ count: 2, name: 'my-counter' }]);
    expect(snapshot?.signals.map(({ name }) => name)).toContain('count');
    expect((await ask('?signal=none')).snapshot?.signals).toEqual([]);

    const inPage = await page.evaluate(
      `import('/base/@id/virtual:statebloom-dev-snapshot').then(({ devSnapshot }) => devSnapshot({ signal: 'count' }))`
    );
    expect(inPage).toMatchObject({
      renders: snapshot?.renders,
      signals: expect.arrayContaining([expect.objectContaining({ name: 'count' })]),
    });
    await page.close();
  });
});
