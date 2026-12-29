#!/usr/bin/env node
// Real-browser framework-interop conformance suite.
//
// Runs `examples/framework-interop-conformance`'s shared specification (the same file the
// happy-dom vitest leg runs) inside real engines (chromium, webkit, firefox), against all eight
// hosts: plain DOM, React, Vue, Svelte, Solid, Angular, Lit and Preact. Then one case per shipped
// component in each host (`src/components/component-spec.ts`), which runs only here.
//
// Usage: node scripts/check-framework-interop-conformance.mjs [--browser chromium,firefox,webkit]
//
// Why a second leg: two of the eighteen cases have no assertions under happy-dom:
//   - `scenario-3-pre-definition-property-replay`. happy-dom 21 upgrades elements, but departs from
//     the specification (it calls `connectedCallback` twice when it upgrades on connect), and
//     ADR-0017 does not accept it as proof of upgrade timing and order.
//     `check-native-upgrade-conformance.mjs` is the real-browser leg for the upgrade path itself.
//   - `a11y-real-enter-key-activates-the-control`. A synthetic `KeyboardEvent` does not drive a
//     native button's default activation identically across engines, so the keypress has to come
//     from outside the page. This script implements that handshake: the page pauses, this script
//     presses Enter through Playwright, the page resumes.
//
// Runs in CI (`.github/workflows/ci.yml`, job `browser-checks`, with the native-upgrade and
// island checks) and on demand as `pnpm check:framework-interop`; it needs the three Playwright
// engines (`pnpm exec playwright install chromium firefox webkit`). The happy-dom leg covers
// sixteen of the eighteen fixture cases; this one covers all eighteen and the component cases.
//
// Loads: one page, bundled by vite (no import map): the example's own sources, its framework
// devDependencies and the built `dist/` of @statebloom/view and @statebloom/ui, which vite resolves through the
// workspace link. That `dist/` must exist before the bundle, and so must the `dist/` of the
// workspace packages it reaches: `@statebloom/observe` (and the core and boundaries it imports),
// loaded by a dynamic import in the development-mode flush trace, which this development-mode
// bundle includes. view's own `boundaries` imports are type-only and erased. The build step is
// `pnpm --filter @statebloom/ui... run build`, which builds ui's workspace dependencies first,
// so it also works on a fresh checkout. The registry is never contacted.
//
// No extra dependencies: `@playwright/test`'s three launchers come from an existing root
// devDependency. Scratch content stays under the example's own `dist-browser/`; the server and
// browsers this script starts are the exact handles it stops (never a `pkill -f` pattern match;
// see `create-statebloom-smoke.mjs`'s `bootCheck`).
import { chromium, firefox, webkit } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgsOrExit } from './lib/cli-args.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..');
const EXAMPLE_DIR = join(repoRoot, 'examples/framework-interop-conformance');
const SERVE_DIR = join(EXAMPLE_DIR, 'dist-browser');

// The eight hosts and the eighteen cases, spelled out rather than read back from the page. A case
// whose recording code never runs (an exception thrown mid-battery, a host dropped from the roster)
// has to fail this gate rather than vanish from both the expectation and the result. Same
// reasoning as `check-native-upgrade-conformance.mjs`'s EXPECTED_SCENARIOS.
const EXPECTED_HOSTS = ['plain-dom', 'react', 'vue', 'svelte', 'solid', 'angular', 'lit', 'preact'];
const EXPECTED_CASES = [
  'scenario-1-primitive-attribute-backed-props',
  'scenario-2-rich-properties-are-not-serialised',
  'scenario-3-pre-definition-property-replay',
  'scenario-4-host-rerender-preserves-statebloom-state',
  'scenario-5-author-children-one-time-projection',
  'scenario-6-callback-fires-once-with-the-current-value',
  'scenario-7-conditional-removal-and-reconnect',
  'scenario-8-key-change-is-replacement-not-state-loss',
  'scenario-9-no-warnings-and-single-ownership',
  'scenario-10-round-trip-binding-converges',
  'a11y-accessible-name-tracks-the-host-owned-input',
  'a11y-focus-survives-a-host-rerender',
  'a11y-keyboard-operable-control-shape',
  'a11y-real-enter-key-activates-the-control',
  'nested-callback-in-a-rich-object-prop-3650',
  'event-name-shapes-3647',
  'real-primitive-overlay-close-3650',
  'callback-prop-interception-diagnostic-3651',
];
// One more case per component, from the list `check:component-elements` compares with the elements the
// packages ship. The page builds its cases from another file, so a component dropped there fails here.
const EXPECTED_COMPONENTS = Object.keys(
  JSON.parse(readFileSync(join(EXAMPLE_DIR, 'src/components/coverage.json'), 'utf8'))
);
EXPECTED_CASES.push(...EXPECTED_COMPONENTS.map((tag) => `component-${tag}`));
const EXPECTED_IDS = EXPECTED_HOSTS.flatMap((host) =>
  EXPECTED_CASES.map((caseId) => `${host}:${caseId}`)
);

const ENGINES = [
  { launcher: chromium, name: 'chromium' },
  { launcher: firefox, name: 'firefox' },
  { launcher: webkit, name: 'webkit' },
];

const USAGE = `usage: node scripts/check-framework-interop-conformance.mjs [--browser ${ENGINES.map(
  ({ name }) => name
).join(',')}]`;

const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function runInherit(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} (cwd=${cwd}) exited with code ${result.status}`);
  }
}

/** @returns {Promise<import('node:http').Server>} */
function startStaticServer(serverRoot) {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      (async () => {
        try {
          const url = new URL(req.url ?? '/', 'http://localhost');
          const requestPath = url.pathname === '/' ? '/browser.html' : url.pathname;
          const body = await readFile(join(serverRoot, decodeURIComponent(requestPath)));
          const contentType = CONTENT_TYPES[extname(requestPath)] ?? 'application/octet-stream';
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
      server.close((error) => (error ? reject(error) : resolvePromise()));
    })
  );
}

/**
 * Renders what the page reported as a block for a failure message. Empty lists print as `none`, so
 * a block that shows nothing wrong is distinguishable from one that was never collected.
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

/** Runs the whole matrix in one engine and returns { engine, failures, adapters }. */
async function runEngine(engineName, launcher, baseUrl) {
  const browser = await launcher.launch();
  const failures = [];
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  const diagnostics = () => formatDiagnostics({ pageErrors, consoleErrors, failedRequests });
  let adapters = {};
  try {
    const page = await browser.newPage();
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('requestfailed', (request) => {
      failedRequests.push(`${request.url()} (${request.failure()?.errorText ?? 'failed'})`);
    });
    page.on('response', (response) => {
      if (response.status() >= 400) failedRequests.push(`${response.status()} ${response.url()}`);
    });

    await page.goto(`${baseUrl}/browser.html`, { waitUntil: 'load' });

    // The keyboard handshake. The page bumps `keyboardRequests` and blocks; this loop presses Enter
    // on whatever the page focused and releases it. One request per host, so six in a full run.
    // These callbacks are serialised into the page, where `window` is a real global.
    let handled = 0;
    for (;;) {
      await page.waitForFunction(
        (seen) => {
          // oxlint-disable-next-line no-undef -- runs in the browser page, not in Node
          const state = window.__conformance;
          return state?.done === true || state?.keyboardRequests > seen;
        },
        handled,
        { timeout: 60_000 }
      );
      // oxlint-disable-next-line no-undef -- runs in the browser page, not in Node
      const done = await page.evaluate(() => window.__conformance.done === true);
      // oxlint-disable-next-line no-undef -- runs in the browser page, not in Node
      const requests = await page.evaluate(() => window.__conformance.keyboardRequests);
      if (requests > handled) {
        await page.keyboard.press('Enter');
        // oxlint-disable-next-line no-undef -- runs in the browser page, not in Node
        await page.evaluate(() => window.__conformance.releaseKeyboard());
        handled += 1;
        continue;
      }
      if (done) break;
    }

    // oxlint-disable-next-line no-undef -- runs in the browser page, not in Node
    const report = await page.evaluate(() => window.__conformance);
    adapters = report.adapters ?? {};
    const results = report.results ?? {};

    for (const id of EXPECTED_IDS) {
      const result = results[id];
      if (result === undefined) {
        failures.push(`${id}: never recorded (battery aborted before reaching it?)`);
        continue;
      }
      if (result.skipped) {
        // Nothing may be skipped in a real browser; that is the purpose of this leg.
        failures.push(`${id}: SKIPPED in a real browser — ${result.detail}`);
        continue;
      }
      if (!result.pass) failures.push(`${id}: FAILED — ${result.detail}`);
    }
    const unexpected = Object.keys(results).filter((key) => !EXPECTED_IDS.includes(key));
    if (unexpected.length > 0) {
      failures.push(`unexpected result keys (spec/harness drift): ${unexpected.join(', ')}`);
    }
    if (pageErrors.length > 0) {
      failures.push(`page reported uncaught errors:\n${diagnostics()}`);
    }
  } catch (error) {
    failures.push(
      `engine crashed: ${error instanceof Error ? error.message : String(error)}\n${diagnostics()}`
    );
  } finally {
    await browser.close();
  }
  return { adapters, engine: engineName, failures };
}

async function main() {
  const { values } = parseCliArgsOrExit({ browser: { type: 'string' } }, { usage: USAGE });
  const wanted = values.browser?.split(',') ?? ENGINES.map(({ name }) => name);
  const unknown = wanted.find((name) => !ENGINES.some((engine) => engine.name === name));
  if (unknown !== undefined) {
    console.error(`Unknown browser "${unknown}".\n${USAGE}`);
    process.exit(2);
  }
  const engines = ENGINES.filter(({ name }) => wanted.includes(name));
  /** @type {string | null} */
  let failedStep = null;
  /** @type {import('node:http').Server | null} */
  let server = null;
  const engineResults = [];
  try {
    failedStep = 'build-runtime';
    console.log('\n[build-runtime] pnpm --filter @statebloom/ui... run build');
    runInherit('pnpm', ['--filter', '@statebloom/ui...', 'run', 'build'], repoRoot);

    failedStep = 'build-fixture-bundle';
    console.log(
      '\n[build-fixture-bundle] vite build (React + Vue + Svelte + Solid + Angular + the shared spec)'
    );
    runInherit(
      'pnpm',
      [
        'exec',
        'vite',
        'build',
        '--config',
        'examples/framework-interop-conformance/vite.config.ts',
      ],
      repoRoot
    );

    failedStep = 'start-server';
    server = await startStaticServer(SERVE_DIR);
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error(`unexpected server address: ${JSON.stringify(address)}`);
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    console.log(`\n[start-server] listening at ${baseUrl}`);

    failedStep = 'browser-check';
    for (const { launcher, name } of engines) {
      console.log(
        `\n[browser-check:${name}] running ${EXPECTED_IDS.length} host/case combinations`
      );
      const result = await runEngine(name, launcher, baseUrl);
      engineResults.push(result);
      if (result.failures.length === 0) {
        const versions = Object.entries(result.adapters)
          .map(([host, meta]) => `${host}@${meta.version}`)
          .join(', ');
        console.log(`[browser-check:${name}] OK — all ${EXPECTED_IDS.length} passed (${versions})`);
      } else {
        console.error(`[browser-check:${name}] FAILED:\n  ${result.failures.join('\n  ')}`);
      }
    }

    const failed = engineResults.filter((r) => r.failures.length > 0);
    if (failed.length > 0) {
      throw new Error(`one or more engines failed: ${failed.map((r) => r.engine).join(', ')}`);
    }

    failedStep = null;
    console.log(
      JSON.stringify({
        adapters: engineResults[0]?.adapters ?? {},
        cases: EXPECTED_CASES.length,
        engines: engineResults.map((r) => r.engine),
        failedStep: null,
        generatedAt: new Date().toISOString(),
        hosts: EXPECTED_HOSTS,
        verdict: 'ok',
      })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n[framework-interop-conformance] FAILED at step "${failedStep}": ${message}`);
    console.log(
      JSON.stringify({
        engines: engineResults,
        error: message,
        failedStep,
        generatedAt: new Date().toISOString(),
        verdict: 'failed',
      })
    );
    process.exitCode = 1;
  } finally {
    if (server !== null) await stopStaticServer(server);
  }
}

main().catch((error) => {
  console.error('[framework-interop-conformance] unhandled error:', error);
  process.exitCode = 1;
});
