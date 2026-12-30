#!/usr/bin/env node
// Proves the page a new project can run without a build step. It packs `create-statebloom`,
// scaffolds a `--minimal` project with the packed bin, serves that project's folder with the page policy of
// `@statebloom/view/content-security-policy`, and loads `no-build.html` in Chromium, Firefox and
// WebKit. It fails when
//   - the packed `vendor/statebloom-view.js` differs from a bundle of the current build, which is
//     what a `prepack` that stopped writing the file would ship;
//   - the page requests anything from another origin, or the server has no file it asks for;
//   - the page breaks a directive of the policy or throws;
//   - the counter does not render, or does not count a click.
//
// `pnpm check:create-statebloom-nobuild`, and the `browser-checks` job of
// `.github/workflows/ci.yml`. It needs Playwright's browsers (`STATEBLOOM_ENGINES` picks a subset)
// and no network. Scratch content lives under `os.tmpdir()` and is kept when a step fails.
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoRoot } from './lib/create-local.mjs';
import { runInherit } from './lib/run.mjs';
import { ENGINES, recordViolations, requestedEngines } from './lib/scaffold-policy.mjs';
import { startStaticServer, stopStaticServer } from './lib/static-server.mjs';
import { bundleView, VENDOR_PATH } from './lib/vendor-view.mjs';

/** Packs `create-statebloom` (its `prepack` builds it) and scaffolds with the packed bin. */
async function scaffoldFromPack(scratchRoot) {
  runInherit(
    'pnpm',
    ['--filter', 'create-statebloom', 'pack', '--pack-destination', scratchRoot],
    repoRoot
  );
  const tarball = (await readdir(scratchRoot)).find((name) => name.endsWith('.tgz'));
  if (tarball === undefined) throw new Error(`pnpm pack wrote no tarball to ${scratchRoot}`);
  runInherit('tar', ['-xzf', tarball], scratchRoot);
  const appDir = join(scratchRoot, 'app');
  const bin = join('package', 'bin', 'create-statebloom.mjs');
  runInherit('node', [bin, '--minimal', appDir], scratchRoot);
  return appDir;
}

async function assertVendorMatchesBuild(appDir) {
  const shipped = await readFile(join(appDir, VENDOR_PATH), 'utf8');
  if (shipped !== (await bundleView())) {
    throw new Error(
      `the packed ${VENDOR_PATH} does not match a bundle of the current build. ` +
        'The "prepack" of create-statebloom has to write it (scripts/lib/vendor-view.mjs).'
    );
  }
}

async function checkPage(name, origin) {
  const browser = await ENGINES[name].launch();
  try {
    const context = await browser.newContext();
    const problems = [];
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (new URL(url).origin === origin) return route.continue();
      problems.push(`request to another origin: ${url}`);
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
    page.on('response', (response) => {
      // Browsers ask for a favicon that the page does not name.
      if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) {
        problems.push(`${response.status()} for ${response.url()}`);
      }
    });
    await page.addInitScript(recordViolations);
    await page.goto(`${origin}/no-build.html`, { waitUntil: 'load' });
    const button = page.locator('sb-hello-counter button');
    try {
      await button.filter({ hasText: 'count is 0' }).click({ timeout: 10_000 });
      await button.filter({ hasText: 'count is 1' }).waitFor({ timeout: 10_000 });
    } catch (error) {
      problems.push(`the counter did not render and count a click: ${error.message}`);
    }
    problems.push(...(await page.evaluate(() => globalThis.policyViolations)));
    if (problems.length > 0) throw new Error(`no-build.html in ${name}:\n${problems.join('\n')}`);
    console.log(`[nobuild] ${name}: the page works, from its own origin, under the policy`);
  } finally {
    await browser.close();
  }
}

async function main() {
  const engines = requestedEngines();
  runInherit('pnpm', ['--filter', '@statebloom/view...', 'run', 'build'], repoRoot);
  const scratchRoot = await mkdtemp(join(tmpdir(), 'check-create-statebloom-nobuild-'));
  console.log(`[nobuild] scratch: ${scratchRoot}`);
  const appDir = await scaffoldFromPack(scratchRoot);
  await assertVendorMatchesBuild(appDir);

  const { PAGE_POLICY, policyHeader } =
    await import('../packages/view/dist/content-security-policy.js');
  const server = await startStaticServer(appDir, policyHeader(PAGE_POLICY));
  try {
    const origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
    for (const name of engines) await checkPage(name, origin);
  } finally {
    await stopStaticServer(server);
  }
  await rm(scratchRoot, { recursive: true, force: true });
}

await main();
