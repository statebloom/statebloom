#!/usr/bin/env node
// The editable example of /no-build/ in the built site (site/dist), served with the headers of
// dist/_headers, in Chromium, Firefox and WebKit. It fails when
//   - the counter does not render and count, or an edit does not show after Run by keyboard;
//   - the frame can read the docs page;
//   - a coded diagnostic of the edited code does not reach the reader with its link;
//   - the docs page breaks its Content-Security-Policy.
//
// `pnpm check:docs-playground`, after `pnpm build:site`. `STATEBLOOM_ENGINES` picks engines.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINES, recordViolations, requestedEngines } from './lib/scaffold-policy.mjs';

const DIST = join(dirname(fileURLToPath(import.meta.url)), '../site/dist');
const TYPES = { '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript' };

/** The headers Pages sends for `path`: the rules of `_headers` in file order, `! name` detaching. */
function headersFor(rules, path) {
  const headers = {};
  let applies = false;
  for (const line of rules.split('\n')) {
    if (line.startsWith('#') || line.trim() === '') continue;
    if (!line.startsWith(' ')) {
      applies = new RegExp(`^${line.trim().replaceAll('*', '.*')}$`).test(path);
    } else if (applies) {
      const text = line.trim();
      if (text.startsWith('! ')) delete headers[text.slice(2).toLowerCase()];
      else {
        const colon = text.indexOf(':');
        headers[text.slice(0, colon).toLowerCase()] = text.slice(colon + 1).trim();
      }
    }
  }
  return headers;
}

async function serve() {
  const rules = await readFile(join(DIST, '_headers'), 'utf8');
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    try {
      const file = join(DIST, pathname.endsWith('/') ? `${pathname}index.html` : pathname);
      const body = await readFile(file);
      response.writeHead(200, {
        ...headersFor(rules, pathname),
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  return server;
}

async function check(browser, origin) {
  const page = await browser.newPage();
  await page.addInitScript(recordViolations);
  const violations = [];
  page.on('console', (message) => {
    if (/content.security.policy/i.test(message.text())) violations.push(message.text());
  });
  await page.goto(`${origin}/no-build/`);
  const frame = page.frameLocator('iframe[title="Result of the example"]');
  await frame.getByRole('button', { name: 'count is 0' }).click();
  await frame.getByRole('button', { name: 'count is 1' }).waitFor();

  const source = page.getByRole('textbox', { name: 'Source of the example page' });
  const original = await source.inputValue();
  await source.fill(original.replace('count is', 'clicks:'));
  await source.press('Control+Enter');
  await frame.getByRole('button', { name: 'clicks: 0' }).waitFor();

  const inner = page.frames().find((candidate) => candidate.url().endsWith('/try/frame/'));
  const reach = await inner.evaluate(() => {
    try {
      return `read "${globalThis.parent.document.title}"`;
    } catch {
      return 'blocked';
    }
  });
  if (reach !== 'blocked') throw new Error(`the frame ${reach} from the docs page`);
  if (violations.length > 0) throw new Error(violations.join('\n'));

  await source.fill(original.replace('${count()}', '${count}'));
  await page.getByRole('button', { name: 'Run' }).click();
  const link = page.getByRole('link', { name: 'About SB201' }).first();
  await link.waitFor();
  if ((await link.getAttribute('href')) !== '/diagnostics/#SB201') {
    throw new Error('the diagnostic links elsewhere');
  }
  await page.close();
}

async function main() {
  const server = await serve();
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  try {
    for (const name of requestedEngines()) {
      const browser = await ENGINES[name].launch();
      try {
        await check(browser, `http://127.0.0.1:${address.port}`);
        console.log(`[docs-playground] ${name}: OK`);
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

main().catch((error) => {
  console.error(`check:docs-playground failed: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
