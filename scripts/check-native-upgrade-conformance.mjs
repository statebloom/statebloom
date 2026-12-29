#!/usr/bin/env node
// Real-browser native-upgrade / light-DOM conformance suite. Proves `defineView`'s late-upgrade
// and content-projection behaviour in real browsers. The unit tests also run in real engines
// (Vitest Browser Mode, `vitest.browser-mode.ts`), but this suite covers what they do not set up:
// markup built by the HTML parser before the defining module has loaded.
//
// Drives `scripts/native-upgrade-conformance/fixture.html` (a static page with parser-created,
// pre-upgrade markup and an intentionally delayed `import()` of the defining module) in chromium,
// firefox and webkit.
// Nothing here simulates upgrade: the browser's own HTML parser builds the element, and the
// browser's own custom-element upgrade algorithm runs when `customElements.define` is called,
// exactly as a real late-loading consumer would see it.
//
// The fixture page runs its own assertions in-page (`window.__conformance.results`), because the
// identity/timing checks the nine required scenarios need (same-node checks across a synchronous
// upgrade + render, `document.activeElement` continuity, disposer-run counts) must observe the
// browser's real synchronous upgrade reaction with no Playwright-injected step boundary between
// actions; see the fixture's header comment. This script is the harness: it builds the real
// runtime package, serves it, drives each engine, and asserts every recorded scenario passed.
//
// Runs in CI (`.github/workflows/ci.yml`, job `browser-checks`) on every push and pull request, and
// on demand as `pnpm check:native-upgrade`. It needs the three Playwright engines:
// `pnpm exec playwright install chromium firefox webkit`.
//
// When an engine's fixture never reaches its ready condition, the failure lists the page errors,
// console errors and failed requests the page produced, so the cause (a module specifier the page
// cannot resolve, a 404 on an import) is in the output instead of a bare timeout.
//
// No extra dependencies: `@playwright/test` (chromium/firefox/webkit) is an existing root
// devDependency. Scratch content lives under `os.tmpdir()` only and is removed on every exit path:
// a passing run, a failing run and an interrupt. Server/browser cleanup closes the exact handles
// this script started, never a `pkill -f` pattern match (see `create-statebloom-smoke.mjs`'s
// `bootCheck`).
import { chromium, firefox, webkit } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { constants as osConstants, tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, '..');

const RUNTIME_DIST_DIR = join(repoRoot, 'packages/view/dist');
const FIXTURE_DIR = join(__dirname, 'native-upgrade-conformance');

// The built `view.js` (and its leaf deps, render.js/template-directives.js) import `lit-html` and
// three of its subpaths as bare specifiers, which a bundler or Node resolves but a raw browser
// `<script type="module">` does not. lit-html is resolved from `@statebloom/view`'s own
// `node_modules` (its real, pinned dependency, not this script's), so these are the same bytes any
// consumer's bundler would use. It is vendored whole-package into the scratch server root with a
// trailing-slash import map entry, so every subpath resolves without enumerating each one. Unlike
// `create-statebloom-nobuild-check.mjs`'s CDN approach, this never touches the network, so the
// check does not depend on esm.sh being reachable.
// lit-html is the runtime's only bare import on this page: `flush-trace.js` loads
// `@statebloom/observe` only where `process.env.NODE_ENV` can be read, which a browser page without
// a bundler cannot, so the import map has no workspace package. A new bare import in the runtime's
// graph fails here with the browser's "Failed to resolve module specifier" (printed by
// `formatDiagnostics`).
// `lit-html`'s `exports` map does not expose `./package.json`, so resolve its main entry file and
// walk up to the directory containing that package's `package.json` instead of resolving the
// manifest directly.
const runtimeRequire = createRequire(join(repoRoot, 'packages/view/package.json'));
async function findLitHtmlPackageDir() {
  let dir = dirname(runtimeRequire.resolve('lit-html'));
  while (true) {
    try {
      const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
      if (manifest.name === 'lit-html') return dir;
    } catch {
      // no package.json at this level (or it is some other package); keep walking up
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error('could not locate the lit-html package root');
    dir = parent;
  }
}

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

// The nine required scenarios, plus the pre-upgrade rich-property replay check the fixture proves
// through real interaction rather than a plain read-back, plus scenario 10: a compound part whose
// tag is defined before its Root's joins the Root once the Root is defined (an upgrade-order
// path happy-dom does not reproduce). Kept as an explicit list (not "however many keys are
// present") so a scenario whose recording code never runs (a thrown error mid-battery, say) fails
// this gate instead of disappearing.
const EXPECTED_SCENARIOS = [
  'scenario1-parser-created-unknown-element',
  'scenario2-primitive-prop-replay',
  'scenario2-rich-property-replay-invokes-preupgrade-callback',
  'scenario3-upgrade-preserves-identity',
  'scenario4-child-identity-and-relationships-survive',
  'scenario4-original-listener-still-fires',
  'scenario5-no-duplicate-projected-content',
  'scenario6-post-connect-append-is-not-projected',
  'scenario7-disconnect-runs-cleanup-once',
  'scenario7-reconnect-preserves-content-without-recapture',
  'scenario8-no-uncaught-errors',
  'scenario9-focus-preserved-across-late-definition',
  'scenario10-part-defined-before-root-joins-root',
];

const ENGINES = [
  { name: 'chromium', launcher: chromium },
  { name: 'firefox', launcher: firefox },
  { name: 'webkit', launcher: webkit },
];

function runInherit(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} (cwd=${cwd}) exited with code ${result.status}`);
  }
}

async function buildRuntimeDist() {
  runInherit('pnpm', ['--filter', '@statebloom/view...', 'run', 'build'], repoRoot);
}

/**
 * Stages a scratch server root with the real built runtime dist, the vendored `lit-html` package,
 * and the fixture page/component, with an import map inserted into the served copy of
 * `fixture.html` (never the source file) so every bare specifier the runtime imports resolves to
 * the vendored copy.
 */
async function stageServerRoot(scratchRoot) {
  const serverRoot = join(scratchRoot, 'server-root');
  await mkdir(serverRoot, { recursive: true });
  await cp(RUNTIME_DIST_DIR, join(serverRoot, 'runtime-dist'), { recursive: true });
  await cp(await findLitHtmlPackageDir(), join(serverRoot, 'vendor/lit-html'), { recursive: true });
  await cp(join(FIXTURE_DIR, 'component.mjs'), join(serverRoot, 'component.mjs'));

  const originalHtml = await readFile(join(FIXTURE_DIR, 'fixture.html'), 'utf8');
  const importMap = {
    imports: {
      'lit-html': '/vendor/lit-html/lit-html.js',
      'lit-html/': '/vendor/lit-html/',
    },
  };
  if (!originalHtml.includes('<head>')) {
    throw new Error(
      `${join(FIXTURE_DIR, 'fixture.html')} has no <head> to insert an import map into`
    );
  }
  const rewrittenHtml = originalHtml.replace(
    '<head>',
    `<head>\n    <script type="importmap">${JSON.stringify(importMap)}</script>`
  );
  await writeFile(join(serverRoot, 'fixture.html'), rewrittenHtml, 'utf8');

  return serverRoot;
}

/** @returns {Promise<import('node:http').Server>} */
function startStaticServer(serverRoot) {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      (async () => {
        try {
          const url = new URL(req.url ?? '/', 'http://localhost');
          const requestPath = url.pathname === '/' ? '/fixture.html' : url.pathname;
          const filePath = join(serverRoot, decodeURIComponent(requestPath));
          const body = await readFile(filePath);
          const contentType = CONTENT_TYPES[extname(filePath)] ?? 'application/octet-stream';
          res.writeHead(200, { 'Content-Type': contentType });
          res.end(body);
        } catch {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('not found');
        }
      })();
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolvePromise(server));
  });
}

function stopStaticServer(server) {
  return /** @type {Promise<void>} */ (
    new Promise((resolvePromise, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolvePromise();
      });
    })
  );
}

/**
 * Renders what the page reported as a block for a failure message. Empty lists print as `none`, so
 * a diagnostic block that shows nothing wrong is distinguishable from one that was never collected.
 */
function formatDiagnostics({ pageErrors, consoleErrors, failedRequests }) {
  const section = (label, entries) =>
    entries.length === 0
      ? `    ${label}: none`
      : `    ${label}:\n${entries.map((entry) => `      ${entry}`).join('\n')}`;
  return [
    section('page errors', pageErrors),
    section('console errors', consoleErrors),
    section('failed requests', failedRequests),
  ].join('\n');
}

const READY_TIMEOUT_MS = 15_000;

/**
 * Waits for a flag the fixture raises on `window.__conformance`, or for the fixture to report that
 * its battery aborted. An abort carries the error the page caught, so a throw inside the battery
 * names itself instead of surfacing as a bare timeout.
 */
async function waitForFixtureFlag(page, flag) {
  await page.waitForFunction(
    // These callbacks are serialized and run inside the browser page, where `window` is a real
    // global, not an undefined reference in this file.
    // oxlint-disable-next-line no-undef -- runs in the browser page, not in Node
    (name) => window.__conformance?.[name] === true || window.__conformance?.fatal !== undefined,
    flag,
    { timeout: READY_TIMEOUT_MS }
  );
  // oxlint-disable-next-line no-undef -- runs in the browser page, not in Node
  const fatal = await page.evaluate(() => window.__conformance.fatal);
  if (fatal !== undefined) throw new Error(`fixture battery aborted: ${fatal}`);
}

/** Runs the fixture in one engine and returns { engine, failures: string[] }. */
async function runEngine(engineName, launcher, baseUrl) {
  const browser = await launcher.launch();
  const failures = [];
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  const diagnostics = () => formatDiagnostics({ pageErrors, consoleErrors, failedRequests });
  try {
    const page = await browser.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    page.on('requestfailed', (request) => {
      failedRequests.push(`${request.url()} (${request.failure()?.errorText ?? 'failed'})`);
    });
    page.on('response', (response) => {
      if (response.status() >= 400) failedRequests.push(`${response.status()} ${response.url()}`);
    });

    await page.goto(`${baseUrl}/fixture.html`, { waitUntil: 'load' });

    // These callbacks are serialized and run inside the browser page (Playwright's
    // waitForFunction/evaluate), not in this script's Node.js scope; `window` is a real browser
    // global there, not an undefined reference in this file.
    //
    // The fixture pauses right after scenario 9 (focus preservation) and before scenario 7
    // (disconnect/reconnect, which would blur the button again for unrelated reasons). This is the
    // one window where a real keyboard-operability-after-upgrade check can run: the button is
    // still focused, and the check needs an OS-input-level keypress that Playwright drives, not a
    // synthetic in-page KeyboardEvent (several engines do not wire that to a native <button>'s
    // default activation the same way a real keypress does).
    await waitForFixtureFlag(page, 'readyForKeyboardCheck');
    const focusResultBeforeKeyboard = await page.evaluate(
      // oxlint-disable-next-line no-undef -- see comment above
      () => window.__conformance.results['scenario9-focus-preserved-across-late-definition']
    );
    if (focusResultBeforeKeyboard?.pass) {
      // oxlint-disable-next-line no-undef -- see comment above
      const before = await page.evaluate(() => window.__conformance.getOriginalListenerFireCount());
      await page.keyboard.press('Enter');
      // oxlint-disable-next-line no-undef -- see comment above
      const after = await page.evaluate(() => window.__conformance.getOriginalListenerFireCount());
      if (after !== before + 1) {
        failures.push(
          `keyboard-operability-enter-press: FAILED — listener fire count was ${before} before Enter, ${after} after (expected ${before + 1})`
        );
      }
    } else {
      failures.push(
        'keyboard-operability-enter-press: SKIPPED — scenario 9 (focus preservation) did not pass, so the button was not reliably focused'
      );
    }
    await page.evaluate(() => {
      // oxlint-disable-next-line no-undef -- see comment above
      window.__conformance.keyboardCheckDone = true;
    });

    await waitForFixtureFlag(page, 'done');

    // oxlint-disable-next-line no-undef -- see comment above
    const results = await page.evaluate(() => window.__conformance.results);

    for (const scenario of EXPECTED_SCENARIOS) {
      const result = results[scenario];
      if (result === undefined) {
        failures.push(`${scenario}: never recorded (battery aborted before reaching it?)`);
        continue;
      }
      if (!result.pass) {
        failures.push(`${scenario}: FAILED — ${JSON.stringify(result.detail)}`);
      }
    }
    const unexpected = Object.keys(results).filter((key) => !EXPECTED_SCENARIOS.includes(key));
    if (unexpected.length > 0) {
      failures.push(
        `unexpected scenario keys recorded (fixture/harness drift): ${unexpected.join(', ')}`
      );
    }

    if (pageErrors.length > 0 || consoleErrors.length > 0) {
      failures.push(`browser reported errors:\n${diagnostics()}`);
    }
  } catch (error) {
    failures.push(
      `engine crashed: ${error instanceof Error ? error.message : String(error)}\n${diagnostics()}`
    );
  } finally {
    await browser.close();
  }
  return { engine: engineName, failures };
}

const SCRATCH_PREFIX = 'native-upgrade-conformance-';

async function main() {
  const scratchRoot = await mkdtemp(join(tmpdir(), SCRATCH_PREFIX));
  console.log(`[native-upgrade-conformance] scratch root: ${scratchRoot}`);

  // The `finally` below removes the scratch root on a pass and on a failure. A signal skips it, so
  // an interrupt removes the root synchronously and exits; Playwright's own exit hook kills any
  // browser it launched.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      rmSync(scratchRoot, { recursive: true, force: true });
      process.exit(128 + osConstants.signals[signal]);
    });
  }

  /** @type {string | null} */
  let failedStep = null;
  /** @type {import('node:http').Server | null} */
  let server = null;
  const engineResults = [];
  try {
    failedStep = 'build-runtime';
    console.log('\n[build-runtime] pnpm --filter @statebloom/view... run build');
    await buildRuntimeDist();

    failedStep = 'stage-server-root';
    const serverRoot = await stageServerRoot(scratchRoot);
    console.log(`\n[stage-server-root] staged ${serverRoot}`);

    failedStep = 'start-server';
    server = await startStaticServer(serverRoot);
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error(`unexpected server address: ${JSON.stringify(address)}`);
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    console.log(`\n[start-server] listening at ${baseUrl}`);

    failedStep = 'browser-check';
    for (const { name, launcher } of ENGINES) {
      console.log(`\n[browser-check:${name}] loading fixture.html, running the scenario battery`);
      const result = await runEngine(name, launcher, baseUrl);
      engineResults.push(result);
      if (result.failures.length === 0) {
        console.log(
          `[browser-check:${name}] OK — all ${EXPECTED_SCENARIOS.length} scenarios passed`
        );
      } else {
        console.error(`[browser-check:${name}] FAILED:\n  ${result.failures.join('\n  ')}`);
      }
    }

    const anyFailed = engineResults.some((r) => r.failures.length > 0);
    if (anyFailed) {
      throw new Error(
        `one or more engines failed: ${engineResults
          .filter((r) => r.failures.length > 0)
          .map((r) => r.engine)
          .join(', ')}`
      );
    }

    failedStep = null;
    console.log('\n[native-upgrade-conformance] all engines passed');

    console.log(
      JSON.stringify({
        verdict: 'ok',
        failedStep: null,
        engines: engineResults.map((r) => r.engine),
        generatedAt: new Date().toISOString(),
      })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n[native-upgrade-conformance] FAILED at step "${failedStep}": ${message}`);
    console.log(
      JSON.stringify({
        verdict: 'failed',
        failedStep,
        error: message,
        engines: engineResults,
        generatedAt: new Date().toISOString(),
      })
    );
    process.exitCode = 1;
  } finally {
    try {
      if (server !== null) await stopStaticServer(server);
    } finally {
      await rm(scratchRoot, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  console.error('[native-upgrade-conformance] unhandled error:', error);
  process.exitCode = 1;
});
