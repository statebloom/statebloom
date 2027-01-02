#!/usr/bin/env node
// Shipped elements in pages a server renders: Next (App Router), Nuxt and Astro, the hosts of
// examples/framework-interop-ssr. Each is built to static HTML, which its server renderer writes, and
// loaded in Chromium, Firefox and WebKit. With the scripts held back, the check types into the
// server's input; then it lets the framework hydrate and fails when
//   - the console has an error or a warning, or the page throws;
//   - an attribute or a child the server wrote is gone, or the input is another node;
//   - the typed text is lost, an element did not upgrade, or an event does not reach the host.
// On each host's `/mismatch/` page the server and the browser render different text; the check
// fails unless the framework reports it, which shows that a real mismatch would be seen.
//
// `pnpm check:ssr-interop-conformance`. Needs `pnpm build` and Playwright's browsers (`STATEBLOOM_ENGINES` picks
// a subset).
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINES, requestedEngines } from './lib/scaffold-policy.mjs';
import { startStaticServer, stopStaticServer } from './lib/static-server.mjs';

const EXAMPLE = join(dirname(fileURLToPath(import.meta.url)), '../examples/framework-interop-ssr');

const HOSTS = {
  next: { build: ['next', 'build'], out: 'out' },
  nuxt: { build: ['nuxt', 'generate'], out: '.output/public' },
  astro: { build: ['astro', 'build'], out: 'dist' },
};

const REPORTED_MISMATCH = /hydrat|mismatch|#418/i;

// Firefox names the code Playwright evaluates in the page "debugger eval code". `fill()` measures the
// input while the scripts are held back, and Firefox may warn that this forced a layout before the
// page had loaded. No code of the page has that name.
const FROM_PLAYWRIGHT = /\{file: "debugger eval code/;

function build(host) {
  const [command, ...args] = HOSTS[host].build;
  // The example's own binaries: `pnpm exec` in a folder without a package.json finds no package once
  // a build has written there.
  const result = spawnSync(join(EXAMPLE, 'node_modules/.bin', command), args, {
    cwd: join(EXAMPLE, host),
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: '1',
      NUXT_TELEMETRY_DISABLED: '1',
      ASTRO_TELEMETRY_DISABLED: '1',
    },
    stdio: 'inherit',
  });
  if (result.status !== 0) throw new Error(`${host}: the build failed`);
}

function watch(page) {
  const problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => {
    if (!['error', 'warning'].includes(message.type())) return;
    if (!FROM_PLAYWRIGHT.test(message.text())) problems.push(message.text());
  });
  return problems;
}

async function checkPage(browser, origin) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const problems = watch(page);
  const gate = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  await context.route(/\.m?js(\?.*)?$/, async (route) => {
    await gate.promise;
    await route.continue();
  });
  const expect = (condition, what) => {
    if (!condition) problems.push(what);
  };

  await page.goto(`${origin}/`, { waitUntil: 'commit' });
  const input = page.locator('input[name="email"]');
  await input.fill('maya@example.com');
  const server = await input.evaluateHandle((element) => element);
  expect(
    (await input.getAttribute('class')) === null,
    'the element upgraded before any script ran'
  );
  gate.resolve();

  await page.locator('main[data-hydrated]').waitFor();
  await page.locator('input[name="email"][class]').waitFor();
  expect(
    await input.evaluate((element, before) => element === before, server),
    'the input was replaced'
  );
  expect((await input.inputValue()) === 'maya@example.com', 'the typed text was lost');
  for (const tag of ['sb-input', 'sb-button']) {
    expect(
      (await page.locator(tag).getAttribute('data-server')) === 'kept',
      `${tag} lost an attribute`
    );
  }
  expect(await page.getByText('We never share it').isVisible(), 'the hint did not render');
  expect((await page.locator('[defer-hydration]').count()) === 0, 'defer-hydration stayed');

  await input.press('Tab');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByRole('button', { name: 'Sent 1' }).waitFor();
  await page.locator('sb-pagination [aria-label*="2"]').click();
  await page.locator('output', { hasText: 'page 2' }).waitFor();
  expect((await input.inputValue()) === 'maya@example.com', 'a host render lost the typed text');
  await context.close();
  return problems;
}

async function checkMismatch(browser, origin) {
  const page = await browser.newPage();
  const problems = watch(page);
  await page.goto(`${origin}/mismatch/`);
  await page.getByText('browser').or(page.getByText('server')).waitFor();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(250);
  await page.close();
  return problems.some((problem) => REPORTED_MISMATCH.test(problem))
    ? []
    : [
        `the seeded mismatch was not reported (${problems.join(' | ') || 'nothing on the console'})`,
      ];
}

async function main() {
  const only = process.argv.slice(2);
  const failures = [];
  for (const host of Object.keys(HOSTS)) {
    if (only.length > 0 && !only.includes(host)) continue;
    build(host);
    const root = join(EXAMPLE, host, HOSTS[host].out);
    const html = await readFile(join(root, 'index.html'), 'utf8');
    if (!/<sb-input[^>]*defer-hydration/.test(html)) {
      failures.push(`${host}: the server's HTML has no deferred <sb-input>`);
    }
    const server = await startStaticServer(root);
    const address = /** @type {import('node:net').AddressInfo} */ (server.address());
    const origin = `http://127.0.0.1:${address.port}`;
    try {
      for (const engine of requestedEngines()) {
        const browser = await ENGINES[engine].launch();
        try {
          const problems = [
            ...(await checkPage(browser, origin)),
            ...(await checkMismatch(browser, origin)),
          ];
          failures.push(...problems.map((problem) => `${host} in ${engine}: ${problem}`));
          if (problems.length === 0) console.log(`[ssr-interop] ${host} in ${engine}: OK`);
        } finally {
          await browser.close();
        }
      }
    } finally {
      await stopStaticServer(server);
    }
  }
  if (failures.length > 0) throw new Error(`\n  ${failures.join('\n  ')}`);
}

main().catch((error) => {
  console.error(`ssr-interop failed: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
