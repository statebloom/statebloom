#!/usr/bin/env node
// No-build CDN snippet verification for create-statebloom. Proves the shipped
// `packages/create-statebloom/template/no-build.html` (a single file with an import map and an
// inline `<script type="module">`, no build step) renders and is interactive when its
// `@statebloom/view/view` import resolves to the real built `packages/view/dist/` output (not a
// hand-copied fixture), served by a `node:http` static file server on a local scratch port. This
// is the manual verification that `template/README.md`'s "No-build CDN snippet" section refers to.
//
// The shipped snippet imports the lean `@statebloom/view/view` entry, not the root barrel. This
// script's browser request-log assertion (see `runBrowserCheck` below) is the real-browser proof
// that the emitted graph never reaches `@floating-ui/dom`/`motion` through that entry,
// with an actual browser load.
//
// Runs in CI (`.github/workflows/ci.yml`, job `browser-checks`) and on demand as
// `pnpm check:create-statebloom-nobuild`. It needs Playwright's Chromium and esm.sh for `lit-html`.
// It is independent of `create-statebloom-smoke`: its own package script, no shared state.
//
// Import map: the shipped `no-build.html` needs exactly one import-map entry
// (`@statebloom/view/view` -> `https://esm.sh/@statebloom/view@0.1.0/view?dev`) because esm.sh
// rewrites a fetched package's own internal bare imports to resolve via esm.sh too
// (whole-dependency-graph CDN resolution from one entry URL, a documented esm.sh feature). This
// harness serves the raw `packages/view/dist/view.js` bytes from a plain static file server with
// no URL rewriting, so every bare import in that graph needs its own import-map entry: `lit-html`
// with the directive subpaths evaluated as soon as the entry is imported (ES-module `export … from`
// semantics). No other package gets one. `@statebloom/observe` (and through it `@statebloom/core`)
// is loaded by the entry's flush tracing only where `process.env.NODE_ENV` can be read, which this
// page cannot, and `assertNoWorkspaceImports` fails by name if the entry's static graph reaches a
// workspace package. `@floating-ui/dom`/`motion` get no entry on
// purpose: if an edit to `view.ts`'s leaf modules routes through
// `anchor-controller.js`/`animation-controller.js`, the resulting bare `import` has nowhere to
// resolve and the page fails to load. The absent map entry is part of the graph assertion. The
// lit-html entries point at esm.sh at the version installed in this workspace (read from the
// installed package, never hand-kept) rather than vendoring them locally; only this test copy of the import map is
// rewritten, never the shipped file. What this checks is "do the real shipped
// `@statebloom/view/view` bytes work in a no-build browser load", not "is esm.sh reachable"; the
// latter cannot be proven before publishing.
//
// No extra dependencies: `@playwright/test` is a root devDependency (browsers are assumed
// pre-installed, as for every other Playwright-driven check in this repo). Scratch content lives
// under `os.tmpdir()` only, never the repo tree. Server/browser cleanup closes the exact handle
// this script started, never a `pkill -f` pattern match (see `create-statebloom-smoke.mjs`'s
// `bootCheck` for why).
import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { constants as osConstants, tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, '..');

const RUNTIME_DIST_DIR = join(repoRoot, 'packages/view/dist');
const NO_BUILD_HTML_SRC = join(repoRoot, 'packages/create-statebloom/template/no-build.html');

// lit-html subpaths the `view` entry evaluates transitively. They are served by esm.sh at the
// version installed for `@statebloom/view`, so the check exercises the version a consumer gets.
const LIT_HTML_SPECIFIERS = [
  'lit-html',
  'lit-html/directive.js',
  'lit-html/directive-helpers.js',
  'lit-html/directives/if-defined.js',
  'lit-html/directives/live.js',
  'lit-html/directives/ref.js',
  'lit-html/directives/repeat.js',
];

const runtimeRequire = createRequire(join(repoRoot, 'packages/view/package.json'));

/** The installed `lit-html` version; its `exports` map hides `package.json`, so walk up from main. */
async function installedLitHtmlVersion() {
  let dir = dirname(runtimeRequire.resolve('lit-html'));
  while (true) {
    try {
      const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
      if (manifest.name === 'lit-html') return manifest.version;
    } catch {
      // no package.json at this level; keep walking up
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error('could not locate the installed lit-html package');
    dir = parent;
  }
}

// Any request URL containing one of these is a graph regression: `@statebloom/view/view`
// must never reach either package. Matched against the path the browser requests, not the import
// specifier, so this catches the dependency regardless of which local/CDN URL served it.
const FORBIDDEN_REQUEST_SUBSTRINGS = ['floating-ui', 'esm.sh/motion', '/motion@'];

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** Run a command, streaming its output live (for steps whose full output must be inspectable). */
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
 * Copies `packages/view/dist/` into the scratch server root (real built bytes, not a
 * fixture) and a rewritten-import-map copy of the shipped `no-build.html` alongside it, pointing
 * `@statebloom/view/view` at this local static server and its one real transitive dep (lit-html)
 * at esm.sh (see header comment). Returns the server root's absolute path.
 */
async function stageServerRoot(scratchRoot) {
  const serverRoot = join(scratchRoot, 'server-root');
  await mkdir(serverRoot, { recursive: true });

  const runtimeDistOut = join(serverRoot, 'runtime-dist');
  await cp(RUNTIME_DIST_DIR, runtimeDistOut, { recursive: true });
  await assertNoWorkspaceImports(join(runtimeDistOut, 'view.js'));

  const litHtmlVersion = await installedLitHtmlVersion();
  const litHtmlEntries = LIT_HTML_SPECIFIERS.map((specifier) => [
    specifier,
    `https://esm.sh/lit-html@${litHtmlVersion}${specifier.slice('lit-html'.length)}`,
  ]);

  const originalHtml = await readFile(NO_BUILD_HTML_SRC, 'utf8');
  const importMap = {
    imports: {
      '@statebloom/view/view': '/runtime-dist/view.js',
      ...Object.fromEntries(litHtmlEntries),
    },
  };
  const importMapMatch = originalHtml.match(/<script type="importmap">[\s\S]*?<\/script>/);
  if (!importMapMatch) {
    throw new Error(`${NO_BUILD_HTML_SRC} has no <script type="importmap"> block to rewrite`);
  }
  const rewrittenHtml = originalHtml.replace(
    importMapMatch[0],
    `<script type="importmap">\n      ${JSON.stringify(importMap)}\n    </script>`
  );
  await writeFile(join(serverRoot, 'no-build.html'), rewrittenHtml, 'utf8');

  return serverRoot;
}

/**
 * Walks the static module graph the browser loads from the `view` entry (`import … from`,
 * `export … from` and bare `import '…'` of relative files) and fails, naming each package, when it
 * reaches a bare `@statebloom/*` import, which this harness's import map has no entry for. A dynamic
 * `import()` is not followed: the entry's only one (`flush-trace.js` loading the span code) runs
 * only where `process.env.NODE_ENV` can be read, which a page without a bundler cannot. Test files
 * in `dist/` are not part of the graph.
 */
async function assertNoWorkspaceImports(entryFile) {
  const specifierPattern = /(?:\bfrom\s*|\bimport\s*)['"]([^'"]+)['"]/g;
  const imported = new Set();
  const seen = new Set();
  const queue = [entryFile];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    // Comment lines are dropped first: prose quoting an import is not an import.
    const source = (await readFile(file, 'utf8')).replaceAll(/^\s*(?:\/\/|\/?\*).*$/gm, '');
    for (const match of source.matchAll(specifierPattern)) {
      const specifier = match[1];
      if (specifier.startsWith('.')) {
        queue.push(join(dirname(file), specifier));
      } else if (specifier.startsWith('@statebloom/')) {
        imported.add(specifier.split('/').slice(0, 2).join('/'));
      }
    }
  }
  if (imported.size > 0) {
    throw new Error(
      `the \`view\` entry's static graph imports ${[...imported].join(', ')}, which a page ` +
        `without a bundler would have to map; this harness maps only \`@statebloom/view/view\` and lit-html`
    );
  }
}

/** Starts a plain static file server over `serverRoot` on an OS-assigned free port. */
function startStaticServer(serverRoot) {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      (async () => {
        try {
          const url = new URL(req.url ?? '/', 'http://localhost');
          const requestPath = url.pathname === '/' ? '/no-build.html' : url.pathname;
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
    server.listen(0, '127.0.0.1', () => {
      resolvePromise(server);
    });
  });
}

/** Closes an `http.Server` by its exact handle — no pattern-matched kill. */
function stopStaticServer(server) {
  return new Promise((resolvePromise, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolvePromise();
    });
  });
}

// `hello-counter.ts`'s exact rendered text at count 0 and after one click (count 1). Used for both
// the assertion and its failure message, so the two cannot drift apart.
const INITIAL_COUNT_TEXT = 'count is 0';
const INCREMENTED_COUNT_TEXT = 'count is 1';

/** Lists what the page reported, so a failure shows the unresolved specifier or failed URL. */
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

async function runBrowserCheck(baseUrl) {
  const browser = await chromium.launch();
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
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

    // The real-browser request log (every URL this page fetches) is the ground-truth emitted
    // graph for the no-build path: a bundler's graph is not the proof here, because a real page
    // load resolves the same bare specifiers a no-build consumer's browser would.
    const requestedUrls = [];
    page.on('request', (request) => {
      requestedUrls.push(request.url());
    });

    await page.goto(`${baseUrl}/no-build.html`, { waitUntil: 'load' });

    const buttonSelector = 'sb-hello-counter button';
    await page.waitForSelector(buttonSelector, { timeout: 10_000 });

    const initialText = (await page.textContent(buttonSelector))?.trim();
    if (initialText !== INITIAL_COUNT_TEXT) {
      throw new Error(
        `initial render mismatch: expected ${JSON.stringify(INITIAL_COUNT_TEXT)}, got ${JSON.stringify(initialText)}`
      );
    }

    await page.click(buttonSelector);
    // This callback is serialized and runs inside the browser page (Playwright's
    // page.waitForFunction), not in this script's Node.js scope; `document` is a real browser
    // global there, not an undefined reference in this file.
    await page.waitForFunction(
      (expected) =>
        // oxlint-disable-next-line no-undef -- see comment above `page.waitForFunction`
        document.querySelector('sb-hello-counter button')?.textContent?.trim() === expected,
      INCREMENTED_COUNT_TEXT,
      { timeout: 10_000 }
    );

    const clickedText = (await page.textContent(buttonSelector))?.trim();
    if (clickedText !== INCREMENTED_COUNT_TEXT) {
      throw new Error(
        `post-click render mismatch: expected ${JSON.stringify(INCREMENTED_COUNT_TEXT)}, got ${JSON.stringify(clickedText)}`
      );
    }

    if (pageErrors.length > 0 || consoleErrors.length > 0 || failedRequests.length > 0) {
      throw new Error(
        `the page reported errors:\n${formatDiagnostics({ pageErrors, consoleErrors, failedRequests })}`
      );
    }

    const forbiddenRequests = requestedUrls.filter((url) =>
      FORBIDDEN_REQUEST_SUBSTRINGS.some((substring) => url.includes(substring))
    );
    if (forbiddenRequests.length > 0) {
      throw new Error(
        `@statebloom/view/view reached a forbidden dependency over the network — this entry ` +
          `must never request @floating-ui/dom or motion:\n${forbiddenRequests.join('\n')}\n\n` +
          `All requests:\n${requestedUrls.join('\n')}`
      );
    }
    const litHtmlRequested = requestedUrls.some((url) => url.includes('lit-html'));
    if (!litHtmlRequested) {
      throw new Error(
        `no request for lit-html was observed — the page's own renderer never loaded, so this ` +
          `graph check is vacuous. All requests:\n${requestedUrls.join('\n')}`
      );
    }
    console.log(
      `[browser-check] request graph OK — requested ${requestedUrls.length} URLs, reached lit-html, ` +
        `reached neither @floating-ui/dom nor motion`
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${detail}\n  page diagnostics:\n${formatDiagnostics({ pageErrors, consoleErrors, failedRequests })}`,
      { cause: error }
    );
  } finally {
    await browser.close();
  }
}

const SCRATCH_PREFIX = 'create-statebloom-nobuild-check-';

async function main() {
  const scratchRoot = await mkdtemp(join(tmpdir(), SCRATCH_PREFIX));
  // Printed before anything can fail, so a hung run still names its scratch root.
  console.log(`[create-statebloom-nobuild-check] scratch root: ${scratchRoot}`);
  // The scratch root is removed on every exit path: pass, failure and interrupt.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      rmSync(scratchRoot, { recursive: true, force: true });
      process.exit(128 + osConstants.signals[signal]);
    });
  }

  let failedStep = null;
  let server = null;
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
    console.log(`\n[browser-check] loading ${baseUrl}/no-build.html, clicking the counter button`);
    await runBrowserCheck(baseUrl);
    console.log('[browser-check] initial render + click-increment both verified');

    failedStep = null;
    console.log(`\n[create-statebloom-nobuild-check] all steps passed`);

    console.log(
      JSON.stringify({
        verdict: 'ok',
        failedStep: null,
        generatedAt: new Date().toISOString(),
      })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n[create-statebloom-nobuild-check] FAILED at step "${failedStep}": ${message}`);
    console.log(
      JSON.stringify({
        verdict: 'failed',
        failedStep,
        error: message,
        generatedAt: new Date().toISOString(),
      })
    );
    process.exitCode = 1;
  } finally {
    if (server !== null) {
      await stopStaticServer(server);
    }
    await rm(scratchRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('[create-statebloom-nobuild-check] unhandled error:', error);
  process.exitCode = 1;
});
