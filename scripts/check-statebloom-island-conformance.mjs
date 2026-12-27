#!/usr/bin/env node
// Real-browser, packed-tarball proof that the no-build StateBloom island
// (examples/statebloom-island/index.html) mounts, styles, and hydrates a real @statebloom/ui
// element outside the pnpm workspace.
//
// Unlike create-statebloom-nobuild-check.mjs (which vendors only lit-html and resolves it via
// esm.sh), this script vendors the whole dependency closure of @statebloom/ui: the packages its
// manifest declares under `dependencies` and `peerDependencies`, and theirs in turn, found by
// walking the manifests (see `collectClosure`), less the workspace packages the page never loads
// (see `staticallyReachedPackages`). Nothing in this file names a package, so a dependency change
// in any package of the closure is followed on its own. Third-party packages are vendored whole by
// directory and workspace packages (today only @statebloom/view) from their built `dist/` plus
// `package.json`. Each gets a trailing-slash import-map entry plus one explicit entry per `exports`
// subpath, never an enumeration of individual files, so a version bump that changes internal file
// names does not break this script.
//
// @statebloom/ui itself is `pnpm pack`ed into an OS scratch dir (as statebloom-pack-check.mjs
// does) and extracted there, because the proof has to run against the packed artifact, not
// workspace source resolution. The registry is never contacted: every package comes from the
// workspace's installed `node_modules` or from the packed tarball.
//
// Loads: @statebloom/ui (packed), and the built `dist/` of the workspace packages its modules
// import. The build step is `pnpm --filter @statebloom/ui... run build`, which builds the
// workspace dependencies first, so it also works on a fresh checkout.
//
// Runs in CI (`.github/workflows/ci.yml`, job `browser-checks`) and on demand as
// `pnpm check:island`. It needs a real package build, a real `pnpm pack`, and Chromium:
// `pnpm exec playwright install chromium`.
//
// When the page fails, the output lists the page errors, console errors and failed requests it
// produced, so a module specifier the page cannot resolve or a 404 names itself.
//
// No extra dependencies: `@playwright/test` and `esbuild` are root devDependencies. Scratch content
// lives under `os.tmpdir()` only and is removed on every exit path: a passing run, a failing run
// and an interrupt. Server/browser cleanup closes the exact handles this script started, never a
// `pkill -f` pattern match.
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { constants as osConstants, tmpdir } from 'node:os';
import { dirname, extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, '..');

const UI_PACKAGE_DIR = join(repoRoot, 'packages/ui');
const ISLAND_HTML_SRC = join(repoRoot, 'examples/statebloom-island/index.html');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

/** Run a command, streaming its output live; throw on non-zero exit. */
function runInherit(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} (cwd=${cwd}) exited with code ${result.status}`);
  }
}

/** Run a command, capturing stdout (still printing it); throw on non-zero exit. */
function runCapture(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} (cwd=${cwd}) exited with code ${result.status}`);
  }
  return result.stdout ?? '';
}

/** `@statebloom/ui...` is @statebloom/ui and every workspace package it depends on, built in order. */
function buildPackages() {
  runInherit('pnpm', ['--filter', '@statebloom/ui...', 'run', 'build'], repoRoot);
}

/** `pnpm pack`s @statebloom/ui into `tarballDir` and returns the tarball's absolute path. */
function packUiPackage(tarballDir) {
  const output = runCapture(
    'pnpm',
    ['--filter', '@statebloom/ui', 'pack', '--pack-destination', tarballDir],
    repoRoot
  );
  const lines = output
    .trim()
    .split('\n')
    .filter((line) => line.trim().length > 0);
  const tarballPath = lines.at(-1)?.trim();
  if (!tarballPath || !tarballPath.endsWith('.tgz')) {
    throw new Error(
      `could not parse tarball path for @statebloom/ui from pnpm pack output:\n${output}`
    );
  }
  return tarballPath;
}

/** Extracts a pnpm/npm tarball (contents nested under a top-level `package/` dir) into `destDir`. */
function extractTarball(tarballPath, destDir) {
  runInherit('tar', ['-xzf', tarballPath, '-C', destDir], repoRoot);
}

/**
 * Finds the directory of the package `name` as `fromDir` sees it: the first
 * `node_modules/<name>` on the walk up from `fromDir`'s real path. Using the real path makes this
 * follow pnpm's layout, where a package's own dependencies are siblings of it in the store and a
 * workspace dependency is a symlink to its `packages/` directory. `exports` maps are never
 * consulted, so a package that hides `./package.json` is found like any other.
 */
async function findDependencyDir(fromDir, name, declaredBy) {
  let dir = await realpath(fromDir);
  while (true) {
    const candidate = join(dir, 'node_modules', name);
    try {
      const manifest = JSON.parse(await readFile(join(candidate, 'package.json'), 'utf8'));
      if (manifest.name === name) return { dir: await realpath(candidate), manifest };
    } catch {
      // not installed at this level; keep walking up
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(
        `${declaredBy} declares ${name}, which is not installed where ${declaredBy} can see it ` +
          `(run pnpm install, or remove ${name} from ${declaredBy}'s dependencies)`
      );
    }
    dir = parent;
  }
}

/** The name in the nearest `package.json` above `file` that has one (a nested `package.json` may
 * carry only `type`). */
async function packageNameOf(file) {
  let dir = dirname(file);
  while (true) {
    try {
      const { name } = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
      if (typeof name === 'string') return name;
    } catch {
      // no package.json at this level; keep walking up
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`no package.json with a name above ${file}`);
    dir = parent;
  }
}

/**
 * The packages whose modules a browser loads from `entryFiles` through static `import`/`export …
 * from` statements, resolved by esbuild the way a browser bundle resolves them. A dynamic
 * `import()` is not followed: the one that matters here, @statebloom/view's `flush-trace.js`
 * loading its span code (and through it @statebloom/observe and @statebloom/core), runs only where
 * `process.env.NODE_ENV` can be read, which a page without a bundler cannot.
 */
async function staticallyReachedPackages(entryFiles) {
  const { metafile } = await build({
    absWorkingDir: repoRoot,
    entryPoints: entryFiles,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    metafile: true,
    // esbuild needs an output directory for several entry points; nothing is written.
    outdir: 'out',
    write: false,
    logLevel: 'silent',
  });
  const reached = new Set();
  const seen = new Set();
  const queue = entryFiles.map((file) => relative(repoRoot, file).split(sep).join('/'));
  while (queue.length > 0) {
    const input = queue.pop();
    if (seen.has(input)) continue;
    seen.add(input);
    reached.add(await packageNameOf(join(repoRoot, input)));
    for (const record of metafile.inputs[input]?.imports ?? []) {
      if (record.kind === 'import-statement' && !record.external) queue.push(record.path);
    }
  }
  return reached;
}

/**
 * The closure of runtime dependencies below `rootManifest`: its `dependencies` and non-optional
 * `peerDependencies`, and theirs in turn. Returns a map from package name to `{ dir, manifest }`.
 * A workspace package is in it only when it is in `reachedPackages`: `dependencies` also lists
 * workspace packages a package imports only for types, or loads only in development, and a page
 * without a bundler never loads those. Third-party packages are vendored whole, with a
 * trailing-slash entry that exposes every file, so their manifests stay the measure.
 * Two versions of one package would need two import-map scopes, which this harness does not
 * build, so a package that resolves to two directories fails by name.
 */
async function collectClosure(rootDir, rootManifest, reachedPackages) {
  const found = new Map();
  const queue = [{ fromDir: rootDir, manifest: rootManifest }];
  while (queue.length > 0) {
    const { fromDir, manifest } = queue.shift();
    const optionalPeers = new Set(
      Object.entries(manifest.peerDependenciesMeta ?? {})
        .filter(([, meta]) => meta?.optional)
        .map(([name]) => name)
    );
    const names = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}).filter((name) => !optionalPeers.has(name)),
    ];
    for (const name of names) {
      // type-only packages (`@types/*`) carry no runtime code for the page to load
      if (name.startsWith('@types/')) continue;
      const resolved = await findDependencyDir(fromDir, name, manifest.name);
      if (!isVendoredWhole(resolved.dir) && !reachedPackages.has(name)) continue;
      const seen = found.get(name);
      if (seen) {
        if (seen.dir !== resolved.dir) {
          throw new Error(
            `${name} resolves to two directories (${seen.dir} and ${resolved.dir}); ` +
              `the import map can hold one version per name`
          );
        }
        continue;
      }
      found.set(name, resolved);
      queue.push({ fromDir: resolved.dir, manifest: resolved.manifest });
    }
  }
  return found;
}

/** Third-party packages are installed under `node_modules` and vendored whole; workspace packages
 * live in `packages/` and are vendored from their built `dist/`. */
function isVendoredWhole(pkgDir) {
  return pkgDir.includes(`${sep}node_modules${sep}`);
}

/** The JavaScript modules `manifest`'s `exports` map names, as paths under `pkgDir`: the entries
 * `addExportsMapEntries` maps for the page. */
function exportedModuleFiles(pkgDir, manifest) {
  return Object.entries(manifest.exports ?? {})
    .filter(([subpath]) => !subpath.includes('*'))
    .map(([, target]) => resolveConditionalExportTarget(target))
    .filter((target) => target !== null && /\.m?js$/.test(target))
    .map((target) => join(pkgDir, target));
}

/**
 * Resolves an `exports` map target (a plain relative-path string, or a nested conditions object
 * like `{ import: { types, default }, default: {...} }`) down to the relative path a browser
 * `import` condition would pick. Tries `import`/`module`/`browser`/`node`/`default` in order,
 * recursing into nested condition objects: the same fallback chain Node/bundlers use, minus the
 * `require`/`types` branches this script never wants.
 */
function resolveConditionalExportTarget(target) {
  if (typeof target === 'string') return target;
  if (target && typeof target === 'object') {
    for (const key of ['import', 'module', 'browser', 'node', 'default']) {
      if (key in target) {
        const resolved = resolveConditionalExportTarget(target[key]);
        if (resolved) return resolved;
      }
    }
  }
  return null;
}

/**
 * Reads `manifest`'s `exports` map and writes one explicit import-map entry per declared subpath
 * (the package's declared public API, not its internal file names) into `importMapImports`,
 * mapping each to `urlPrefix + <resolved relative path>`. Falls back to `main`/`module` when there
 * is no `exports` map.
 */
function addExportsMapEntries(importMapImports, specifier, manifest, urlPrefix) {
  const stripAndPrefix = (relativePath) => `${urlPrefix}${relativePath.replace(/^\.\//, '')}`;

  const exportsMap = manifest.exports;
  if (exportsMap && typeof exportsMap === 'object') {
    for (const [subpath, target] of Object.entries(exportsMap)) {
      if (subpath === './package.json' || subpath.includes('*')) continue;
      const resolved = resolveConditionalExportTarget(target);
      if (!resolved) continue;
      const importMapKey =
        subpath === '.' ? specifier : `${specifier}/${subpath.replace(/^\.\//, '')}`;
      importMapImports[importMapKey] = stripAndPrefix(resolved);
    }
  } else {
    const mainEntry = manifest.module ?? manifest.main ?? 'index.js';
    importMapImports[specifier] = stripAndPrefix(mainEntry);
  }
}

/**
 * Maps each `@statebloom/ui/<module>` specifier the page's own module script imports to the file
 * the manifest's `./*` pattern resolves it to. `addExportsMapEntries` skips patterns: an import map
 * cannot express one (a trailing-slash entry cannot append `.js`), and mapping every module a
 * pattern covers would list files the page never loads.
 */
function addPagePatternEntries(importMapImports, html, specifier, manifest, urlPrefix) {
  for (const [, imported] of html.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
    if (!imported.startsWith(`${specifier}/`) || imported in importMapImports) continue;
    const subpath = `./${imported.slice(specifier.length + 1)}`;
    for (const [pattern, target] of Object.entries(manifest.exports ?? {})) {
      const [prefix, suffix, ...rest] = pattern.split('*');
      if (suffix === undefined || rest.length > 0) continue;
      if (!subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue;
      const resolved = resolveConditionalExportTarget(target);
      if (!resolved) continue;
      const match = subpath.slice(prefix.length, subpath.length - suffix.length);
      const file = resolved.replaceAll('*', () => match).replace(/^\.\//, '');
      importMapImports[imported] = `${urlPrefix}${file}`;
      break;
    }
  }
}

/**
 * The shipped page's own import map is replaced before the page runs, so nothing else would notice
 * it going stale. Its keys must be exactly `@statebloom/ui` and the closure's package names, and
 * a difference fails naming each specifier to add or remove. The one other key it may hold is
 * `@statebloom/ui/`, which resolves the `@statebloom/ui/<module>` subpaths on a CDN that applies
 * the package's `exports` map itself.
 */
function assertShippedImportMapMatchesClosure(shippedImports, closure) {
  const expected = new Set(['@statebloom/ui', ...closure.keys()]);
  const shipped = new Set(Object.keys(shippedImports));
  shipped.delete('@statebloom/ui/');
  const missing = [...expected].filter((name) => !shipped.has(name));
  const extra = [...shipped].filter((name) => !expected.has(name));
  if (missing.length === 0 && extra.length === 0) return;
  const lines = [
    ...missing.map((name) => `  add "${name}" (the closure of @statebloom/ui needs it)`),
    ...extra.map((name) => `  remove "${name}" (nothing in the closure of @statebloom/ui uses it)`),
  ];
  throw new Error(
    `the import map in ${ISLAND_HTML_SRC} differs from the dependency closure of @statebloom/ui:\n${lines.join('\n')}`
  );
}

/**
 * Stages a scratch server root: the extracted @statebloom/ui tarball, every package in its
 * dependency closure, and a rewritten-import-map copy of examples/statebloom-island/index.html
 * (the shipped file itself is never touched). Returns the server root's absolute path.
 */
async function stageServerRoot(scratchRoot, uiTarballPath) {
  const serverRoot = join(scratchRoot, 'server-root');
  await mkdir(serverRoot, { recursive: true });

  const uiExtractDir = join(serverRoot, 'ui-package');
  await mkdir(uiExtractDir, { recursive: true });
  extractTarball(uiTarballPath, uiExtractDir);
  // tarballs nest everything under a top-level `package/` directory
  const uiRoot = join(uiExtractDir, 'package');

  const importMapImports = {};

  // @statebloom/ui: read the packed tarball's own package.json (not the workspace source one),
  // since the proof is against the packed artifact. The whole extracted package dir is served
  // under /ui-package/package/. Its dependencies are looked up from the workspace package, which
  // has the same dependency declarations and an installed `node_modules`.
  const uiManifest = JSON.parse(await readFile(join(uiRoot, 'package.json'), 'utf8'));
  addExportsMapEntries(importMapImports, '@statebloom/ui', uiManifest, '/ui-package/package/');

  // The packed modules are the workspace package's built `dist/` files, which can resolve their
  // imports where the extracted tarball cannot.
  const reached = await staticallyReachedPackages(exportedModuleFiles(UI_PACKAGE_DIR, uiManifest));
  const closure = await collectClosure(UI_PACKAGE_DIR, uiManifest, reached);
  console.log(`[stage-server-root] closure of @statebloom/ui: ${[...closure.keys()].join(', ')}`);

  for (const [specifier, { dir: pkgDir, manifest }] of closure) {
    const vendorDirName = specifier.replace('/', '-');
    const vendorOut = join(serverRoot, 'vendor', vendorDirName);
    if (isVendoredWhole(pkgDir)) {
      await cp(pkgDir, vendorOut, { recursive: true });
    } else {
      // A workspace package: its own `node_modules` is not part of the artifact, only the build
      // output and the manifest that maps to it.
      await cp(join(pkgDir, 'dist'), join(vendorOut, 'dist'), { recursive: true });
      await cp(join(pkgDir, 'package.json'), join(vendorOut, 'package.json'));
    }
    // The trailing-slash entry resolves any subpath whose real file lives at the same relative
    // path it is imported by (e.g. lit-html's `./directives/if-defined.js`) without enumerating
    // individual files. It is a fallback: an exact-match import-map key from addExportsMapEntries
    // always wins over this prefix entry regardless of declaration order.
    importMapImports[`${specifier}/`] = `/vendor/${vendorDirName}/`;

    // Import maps do plain string-prefix substitution and know nothing about npm's `exports`
    // conditions, so subpaths that resolve through `dist/` indirection (framer-motion's `./dom`,
    // @statebloom/view's `./forms`) need an explicit entry. addExportsMapEntries emits one per
    // declared subpath (the package's public API), not per internal file.
    addExportsMapEntries(importMapImports, specifier, manifest, `/vendor/${vendorDirName}/`);
  }

  const originalHtml = await readFile(ISLAND_HTML_SRC, 'utf8');
  const importMapMatch = originalHtml.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  if (!importMapMatch) {
    throw new Error(`${ISLAND_HTML_SRC} has no <script type="importmap"> block to rewrite`);
  }
  assertShippedImportMapMatchesClosure(JSON.parse(importMapMatch[1]).imports, closure);
  addPagePatternEntries(
    importMapImports,
    originalHtml,
    '@statebloom/ui',
    uiManifest,
    '/ui-package/package/'
  );
  const rewrittenHtml = originalHtml.replace(
    importMapMatch[0],
    `<script type="importmap">${JSON.stringify({ imports: importMapImports })}</script>`
  );

  // The shipped page's <link rel="stylesheet"> points at a CDN URL for the published no-build
  // story; this harness rewrites it to the local extracted styles.css too, so the proof does not
  // depend on network reachability. Guarded like the import-map rewrite above: `String.replace`
  // returns the input unchanged on a non-match, which would leave the CDN URL in place and make
  // this script fetch it over the network, against its own offline design (and produce a
  // misleading "styles.css likely failed to load" error if that fetch failed).
  const stylesheetLinkPattern = /<link rel="stylesheet" href="[^"]*" \/>/;
  if (!stylesheetLinkPattern.test(originalHtml)) {
    throw new Error(
      `${ISLAND_HTML_SRC} has no <link rel="stylesheet" href="..." /> tag to rewrite`
    );
  }
  const rewrittenHtmlWithLocalStyles = rewrittenHtml.replace(
    stylesheetLinkPattern,
    '<link rel="stylesheet" href="/ui-package/package/styles.css" />'
  );

  await writeFile(join(serverRoot, 'index.html'), rewrittenHtmlWithLocalStyles, 'utf8');

  return { serverRoot, uiRoot };
}

/** Starts a plain static file server over `serverRoot` on an OS-assigned free port. */
function startStaticServer(serverRoot) {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      (async () => {
        try {
          const url = new URL(req.url ?? '/', 'http://localhost');
          const requestPath = url.pathname === '/' ? '/index.html' : url.pathname;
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
  return new Promise((resolvePromise, reject) => {
    server.close((error) => (error ? reject(error) : resolvePromise()));
  });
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

const INITIAL_VALUE = 'Ada Lovelace';

/**
 * The full conformance proof: the page loads with zero console errors, server-rendered initial
 * state hydrates, a real resolved computed style proves styles.css shipped usable CSS (not just
 * that the class names are present in markup), the page's own unlayered CSS beats a primitive
 * utility although it loads first, and clearing the field and leaving it flips both
 * the visible border color and aria-invalid.
 */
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

    await page.goto(`${baseUrl}/index.html`, { waitUntil: 'load' });
    await page.waitForSelector('sb-input', { timeout: 10_000 });
    // `<sb-input>` renders its real `<input>` into the light DOM (ADR-0008), so there is no shadow
    // root to pierce.
    const inputSelector = 'sb-input input';
    await page.waitForSelector(inputSelector, { timeout: 10_000 });

    // 1. Server-rendered initial state hydrates.
    const initialValue = await page.inputValue(inputSelector);
    if (initialValue !== INITIAL_VALUE) {
      throw new Error(
        `initial hydration mismatch: expected ${JSON.stringify(INITIAL_VALUE)}, got ${JSON.stringify(initialValue)}`
      );
    }

    // 2. A real computed style resolved, which proves styles.css shipped real CSS, not just that
    //    the class names are present in markup. inputBase (packages/ui/src/input.ts)
    //    unconditionally carries `bg-surface`, resolving against tokens.css's --color-surface.
    //
    // These $eval/waitForFunction callbacks below are serialized and run inside the browser page
    // (Playwright's $eval/evaluate/waitForFunction), not in this script's Node.js scope;
    // `getComputedStyle`/`document` are real browser globals there, not undefined references in
    // this file.
    const initialBackground = await page.$eval(
      inputSelector,
      // oxlint-disable-next-line no-undef -- see comment above
      (el) => getComputedStyle(el).backgroundColor
    );
    if (
      initialBackground === 'rgba(0, 0, 0, 0)' ||
      initialBackground === 'transparent' ||
      !initialBackground
    ) {
      throw new Error(
        `expected a real resolved background-color from bg-surface, got ${JSON.stringify(initialBackground)} — ` +
          `styles.css likely failed to load or resolve`
      );
    }

    // 2b. The page's own plain-CSS override wins. index.html's `<style>` (before the stylesheet
    //    link, unlayered) colours the label `var(--accent-strong)` against the label's own
    //    `text-app-fg` utility. It wins only because styles.css puts its utilities in a cascade
    //    layer; with unlayered utilities the utility's class selector would beat it. The expected
    //    colour is read off a probe element, so it is compared as a computed colour, not as text.
    const labelColours = await page.$eval('sb-input label', (label) => {
      // oxlint-disable-next-line no-undef -- see comment above
      const probe = document.createElement('span');
      probe.style.color = 'var(--accent-strong)';
      label.append(probe);
      const colours = {
        // oxlint-disable-next-line no-undef -- see comment above
        label: getComputedStyle(label).color,
        // oxlint-disable-next-line no-undef -- see comment above
        override: getComputedStyle(probe).color,
      };
      probe.remove();
      return colours;
    });
    if (labelColours.label !== labelColours.override) {
      throw new Error(
        `expected the page's unlayered \`sb-input label\` rule to colour the label ` +
          `${labelColours.override}, got ${labelColours.label}: styles.css's utilities are not ` +
          `in a cascade layer, so the page's own CSS loses to them`
      );
    }

    // 3. Clearing the field and leaving it (focusout, not blur: blur does not bubble) flips
    //    validity, in both the DOM channel (data-invalid) and the visible style (border color).
    const validBorderColor = await page.$eval(
      inputSelector,
      // oxlint-disable-next-line no-undef -- see comment above
      (el) => getComputedStyle(el).borderColor
    );

    await page.click(inputSelector);
    await page.fill(inputSelector, '');

    // 3a. Before the focusout below fires, the field must not yet be marked invalid. This proves
    //    index.html's `touched` gate is real, not just that the end state (after leaving the
    //    field) matches regardless of when it flips. `onInput` fires on every keystroke, so a
    //    script that recomputed `invalid` unconditionally would already show invalid here, before
    //    the user has left the field.
    const preBlurAriaInvalid = await page.getAttribute(inputSelector, 'aria-invalid');
    const preBlurDataInvalid = await page.$eval(
      inputSelector,
      // oxlint-disable-next-line no-undef -- see comment above
      (el) => el.closest('sb-input')?.hasAttribute('data-invalid') ?? false
    );
    if (preBlurDataInvalid || preBlurAriaInvalid === 'true') {
      throw new Error(
        `expected the field to NOT be marked invalid immediately after clearing it, before ` +
          `focusout (data-invalid=${preBlurDataInvalid}, aria-invalid=${JSON.stringify(preBlurAriaInvalid)}) — ` +
          `index.html's blur-gated ("touched") validation is not working as claimed`
      );
    }

    // Tab away to move focus elsewhere, firing focusout on the input. Not
    // `page.locator('body').click()`: the field fills nearly the whole <body> here, so a click at
    // body's bounding-box centre lands on the input itself (the two bounding boxes are nearly
    // identical) and never blurs anything. That is the kind of false pass the pre-focusout
    // assertion above catches if these two steps are ever reordered.
    await page.keyboard.press('Tab');

    await page.waitForFunction(
      (selector) =>
        // oxlint-disable-next-line no-undef -- see comment above
        document.querySelector(selector)?.closest('sb-input')?.hasAttribute('data-invalid'),
      inputSelector,
      { timeout: 10_000 }
    );

    const invalidBorderColor = await page.$eval(
      inputSelector,
      // oxlint-disable-next-line no-undef -- see comment above
      (el) => getComputedStyle(el).borderColor
    );
    if (invalidBorderColor === validBorderColor) {
      throw new Error(
        `expected the invalid state's border-color to differ from the valid state's ` +
          `(${JSON.stringify(validBorderColor)}), but both were the same — the invalid:border-destructive ` +
          `utility likely never resolved`
      );
    }

    const ariaInvalid = await page.getAttribute(inputSelector, 'aria-invalid');
    if (ariaInvalid !== 'true') {
      throw new Error(
        `expected aria-invalid="true" after clearing a required field, got ${JSON.stringify(ariaInvalid)}`
      );
    }

    if (pageErrors.length > 0 || consoleErrors.length > 0 || failedRequests.length > 0) {
      throw new Error('the page reported errors');
    }

    console.log(
      `[browser-check] hydration OK (initial value "${initialValue}"), real styling OK ` +
        `(bg ${initialBackground}), plain-CSS override OK (label ${labelColours.label}), ` +
        `validity toggle OK (${validBorderColor} -> ${invalidBorderColor}, aria-invalid=true)`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${message}\n${formatDiagnostics({ pageErrors, consoleErrors, failedRequests })}`
    );
  } finally {
    await browser.close();
  }
}

const SCRATCH_PREFIX = 'statebloom-island-conformance-';

async function main() {
  const scratchRoot = await mkdtemp(join(tmpdir(), SCRATCH_PREFIX));
  console.log(`[statebloom-island-conformance] scratch root: ${scratchRoot}`);

  // The `finally` below removes the scratch root on a pass and on a failure. A signal skips it, so
  // an interrupt removes the root synchronously and exits; Playwright's own exit hook kills any
  // browser it launched.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      rmSync(scratchRoot, { recursive: true, force: true });
      process.exit(128 + osConstants.signals[signal]);
    });
  }

  let failedStep = null;
  let server = null;
  try {
    failedStep = 'build';
    await buildPackages();

    failedStep = 'pack';
    const uiTarballPath = packUiPackage(scratchRoot);
    console.log(`\n[pack] @statebloom/ui -> ${uiTarballPath}`);

    failedStep = 'stage-server-root';
    const { serverRoot } = await stageServerRoot(scratchRoot, uiTarballPath);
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
    await runBrowserCheck(baseUrl);

    failedStep = null;
    console.log(
      JSON.stringify({
        verdict: 'ok',
        failedStep: null,
        generatedAt: new Date().toISOString(),
      })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n[statebloom-island-conformance] FAILED at step "${failedStep}": ${message}`);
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
    try {
      if (server !== null) await stopStaticServer(server);
    } finally {
      await rm(scratchRoot, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  console.error('[statebloom-island-conformance] unhandled error:', error);
  process.exitCode = 1;
});
