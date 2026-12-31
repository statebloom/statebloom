// benchmarks/agents/harness/site.mjs — the built application of one arm in a page, with the server of the task.
// The files come from a static server. The page's own requests to `/api/` are answered by the task, and any address
// without a file gets index.html, as the host of a single-page application does.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { startStaticServer, stopStaticServer } from '../../../scripts/lib/static-server.mjs';

/**
 * @typedef {{ method: string, path: string, body: any }} ApiRequest
 * @typedef {{ status: number, body: unknown, delayMs?: number }} ApiAnswer
 * @typedef {(request: ApiRequest) => ApiAnswer} Api
 */

/**
 * Serves `dist` for as long as `use` runs.
 *
 * @template T
 * @param {string} dist
 * @param {(origin: string) => Promise<T>} visit
 */
export async function withSite(dist, visit) {
  const server = await startStaticServer(dist);
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  try {
    return await visit(`http://127.0.0.1:${port}`);
  } finally {
    await stopStaticServer(server);
  }
}

/**
 * Opens `path` in a new browser profile. `requests` fills with what the page asks the API.
 *
 * @param {{ api: Api, browser: import('@playwright/test').Browser, dist: string, origin: string, path: string }} options
 */
export async function openPage({ api, browser, dist, origin, path }) {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  /** @type {ApiRequest[]} */
  const requests = [];
  await page.route(`${origin}/**`, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/')) {
      const asked = { body: request.postDataJSON(), method: request.method(), path: pathname };
      requests.push(asked);
      const { body, delayMs = 0, status } = api(asked);
      if (delayMs > 0) await new Promise((done) => setTimeout(done, delayMs));
      // The page may be gone by now.
      await route.fulfill({ json: body, status }).catch(() => {});
    } else if (request.isNavigationRequest() && !existsSync(join(dist, pathname, 'index.html'))) {
      await route.fulfill({ path: join(dist, 'index.html') });
    } else await route.continue();
  });
  await page.goto(`${origin}${path}`, { waitUntil: 'load' });
  return { close: () => context.close(), page, requests };
}
