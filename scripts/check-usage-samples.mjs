#!/usr/bin/env node
// scripts/check-usage-samples.mjs: mount every complete sample the component pages and the recipes show,
// in Chromium, and fail when an element is not upgraded, a coded diagnostic is reported or the console
// has an error.
//
// The samples are the code blocks of site/usage/*.md and site/src/pages/recipes.md. Each `html` block is
// served as a page of its own, so the browser parses the markup before any definition exists; the page
// then runs the `ts` blocks of the same document, in order, bundled from the built packages with the
// development checks, under packages/ui/styles.css and the `css` blocks of the document. A block that
// is no complete code (another language, or one that does not parse) is not run and is listed with its
// page. A name a sample leaves to the application (`save`, `tasks`) has its stand-in in
// `APPLICATION_NAMES` below; one that no block of its document uses any more fails.
//
// Types and templates of the same blocks are `pnpm check:templates`; their classes are
// `pnpm check:doc-examples`. One engine is enough here: what differs between engines is
// `pnpm check:element-conformance`.
//
// Usage: node scripts/check-usage-samples.mjs [--skip-build]   (pnpm run check:usage-samples)
// `--skip-build` takes the `dist/` that is there. Needs `pnpm exec playwright install chromium`.
// Exit: 0 clean; 1 a sample failed; 2 the check did not run to a result, which is never a pass.

import { chromium } from '@playwright/test';
import { build, transformSync } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { constants as osConstants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { codeBlocks } from './lib/doc-code.mjs';
import { startStaticServer, stopStaticServer } from './lib/static-server.mjs';
import { parseOptions, REPO_ROOT, runGuard } from './statebloom-guards/lib.mjs';

const USAGE_DIR = 'site/usage';
const RECIPES = 'site/src/pages/recipes.md';
const STYLES = 'packages/ui/styles.css';
// A coded diagnostic (packages/view's `SB` codes), at any console level.
const DIAGNOSTIC = /\bSB\d{3}\b/;
// What a sample's `<img>` gets: the images are the application's.
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

const task = `{ id: '1', title: 'Survey the roof' }`;
/** What the application declares around a sample, by document and name. */
const APPLICATION_NAMES = {
  'breadcrumb.md': { navigate: 'const navigate = () => {};' },
  'checkbox-group.md': { save: 'const save = () => {};' },
  'combobox.md': { save: 'const save = () => {};' },
  'command.md': { run: 'const run = () => {};' },
  'conflict-notice.md': {
    store: `const store = {
      log: {
        conflicts: [
          { change: { title: 'Mine' }, entityId: '1', intentId: '1', serverRevision: 2, serverValue: {} },
        ],
      },
      adoptConflict: () => {},
      clearConflict: () => {},
      update: () => {},
    };`,
  },
  'date-picker.md': { save: 'const save = () => {};' },
  'declarative-form.md': {
    save: 'const save = () => {};',
    task: `const task = ${task};`,
    taskSchema: 'const taskSchema = { safeParse: (data) => ({ success: true, data }) };',
  },
  'dialog.md': { discardDraft: 'const discardDraft = () => {};' },
  'error-state.md': { retry: 'const retry = () => {};' },
  'otp-input.md': { verify: 'const verify = () => {};' },
  'pagination.md': { show: 'const show = () => {};' },
  'reject-notice.md': {
    store: `const store = {
      log: { rejects: [{ intentId: '1', entityId: '1', change: { title: 'Survey' } }] },
      acknowledgeReject: () => {},
      update: () => {},
    };`,
  },
  'side-nav.md': {
    navigator: `import { createHistoryNavigator } from '@statebloom/router';
    const navigator = createHistoryNavigator();`,
  },
  'table.md': { open: 'const open = () => {};', tasks: `const tasks = [${task}];` },
  'tabs.md': { show: 'const show = () => {};' },
  'virtual-list.md': { tasks: `const tasks = [${task}];` },
};

/** Whether `code` is TypeScript as it stands. */
function parses(code) {
  try {
    transformSync(code, { loader: 'ts', logLevel: 'silent' });
    return true;
  } catch {
    return false;
  }
}

/** The documents with samples: their mountable `html` blocks, the script and styles each runs under. */
async function documents() {
  const paths = (await readdir(join(REPO_ROOT, USAGE_DIR)))
    .filter((name) => name.endsWith('.md'))
    .toSorted()
    .map((name) => `${USAGE_DIR}/${name}`);
  const found = [];
  const listed = [];
  const stale = [];
  for (const path of [...paths, RECIPES]) {
    const text = await readFile(join(REPO_ROOT, path), 'utf8');
    const html = [];
    const scripts = [];
    let styles = '';
    for (const { code, lang, line } of codeBlocks(text)) {
      if (lang === 'html') html.push({ code, line });
      else if (lang === 'css') styles += `${code}\n`;
      else if (lang === 'ts' && parses(code)) scripts.push(code);
      else listed.push(`${path}:${line}`);
    }
    const name = path.slice(path.lastIndexOf('/') + 1);
    const names = APPLICATION_NAMES[name] ?? {};
    for (const used of Object.keys(names)) {
      if (!scripts.some((code) => new RegExp(`\\b${used}\\b`).test(code))) {
        stale.push(`${path}: no sample uses the stand-in \`${used}\`; remove it`);
      }
    }
    if (html.length > 0) {
      found.push({ html, name, path, prelude: Object.values(names).join('\n'), scripts, styles });
    } else if (scripts.length > 0) {
      stale.push(`${path}: has a script and no \`html\` block to mount it on`);
    }
  }
  return { found, listed, stale };
}

/** One bundle per document: its `ts` blocks as modules, then the flag the check waits for. */
async function bundle(document, outfile) {
  const entry = document.scripts.map((_, index) => `import 'sample:${index}';`).join('\n');
  await build({
    bundle: true,
    format: 'esm',
    logLevel: 'silent',
    outfile,
    platform: 'browser',
    stdin: { contents: `${entry}\nwindow.__ready = true;`, resolveDir: REPO_ROOT },
    plugins: [
      {
        name: 'samples',
        setup(esbuild) {
          esbuild.onResolve({ filter: /^sample:/ }, (args) => ({
            namespace: 'sample',
            path: args.path.slice('sample:'.length),
          }));
          esbuild.onLoad({ filter: /./, namespace: 'sample' }, (args) => ({
            contents: `${document.prelude}\n${document.scripts[Number(args.path)]}`,
            loader: 'ts',
            resolveDir: REPO_ROOT,
          }));
          // By the package's own name, so that its `exports` decide, as for an application.
          esbuild.onResolve({ filter: /^@statebloom\//, namespace: 'sample' }, (args) =>
            esbuild.resolve(args.path, {
              kind: args.kind,
              resolveDir: join(REPO_ROOT, 'packages', args.path.split('/')[1]),
            })
          );
        },
      },
    ],
  });
}

const pageOf = (html, styles, script) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Sample</title>
    <link rel="icon" href="data:," />
    <link rel="stylesheet" href="/styles.css" />
    <style>${styles}</style>
  </head>
  <body>
${html}
    <script type="module" src="/${script}"></script>
  </body>
</html>
`;

/** Every document's pages, written to `siteRoot`. */
async function stage(found, siteRoot) {
  await writeFile(join(siteRoot, 'styles.css'), await readFile(join(REPO_ROOT, STYLES)));
  const pages = [];
  const failures = [];
  for (const document of found) {
    const script = `${document.name}.js`;
    try {
      await bundle(document, join(siteRoot, script));
    } catch (error) {
      failures.push(`${document.path}: its script does not build: ${error.message}`);
      continue;
    }
    for (const { code, line } of document.html) {
      const file = `${document.name}-${line}.html`;
      await writeFile(join(siteRoot, file), pageOf(code, document.styles, script));
      pages.push({ file, where: `${document.path}:${line}` });
    }
  }
  return { failures, pages };
}

/** What went wrong while the page of one sample mounted. */
async function mount(browser, url) {
  const failures = [];
  const page = await browser.newPage({ locale: 'en-US' });
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error' || DIAGNOSTIC.test(text)) failures.push(`console: ${text}`);
  });
  page.on('pageerror', (error) => failures.push(`uncaught: ${error}`));
  await page.route(/\.(?:avif|gif|jpe?g|png|webp)$/, (route) =>
    route.fulfill({ body: PIXEL, contentType: 'image/png' })
  );
  try {
    await page.goto(url);
    // oxlint-disable-next-line no-undef -- runs in the browser page
    await page.waitForFunction(() => window.__ready === true, undefined, { timeout: 10_000 });
    // Rendering is collected, and the name check runs two tasks after that.
    const undefinedTags = await page.evaluate(async () => {
      // oxlint-disable-next-line no-undef -- runs in the browser page
      const elements = [...document.querySelectorAll('*')].filter((e) => e.localName.includes('-'));
      await Promise.all(elements.map((element) => /** @type {any} */ (element).updateComplete));
      for (let task = 0; task < 4; task += 1) await new Promise((done) => setTimeout(done, 20));
      return elements.filter((e) => !e.matches(':defined')).map((e) => e.localName);
    });
    if (undefinedTags.length > 0) {
      failures.push(`never upgraded: ${[...new Set(undefinedTags)].join(', ')}`);
    }
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  } finally {
    await page.close();
  }
  return failures;
}

async function main(argv) {
  const skipBuild = argv.includes('--skip-build');
  parseOptions(
    argv.filter((arg) => arg !== '--skip-build'),
    []
  );
  if (!skipBuild) {
    const built = spawnSync(
      'pnpm',
      [
        '--filter',
        '@statebloom/ui...',
        '--filter',
        '@statebloom/router...',
        '--filter',
        '@statebloom/store...',
        'run',
        'build',
      ],
      { cwd: REPO_ROOT, stdio: 'inherit' }
    );
    if (built.status !== 0) throw new Error('the build failed');
  }
  const { found, listed, stale } = await documents();
  if (found.length === 0) {
    console.error('check-usage-samples: found no sample; refusing to report green.');
    return 2;
  }

  const siteRoot = await mkdtemp(join(tmpdir(), 'usage-samples-'));
  // A signal skips the `finally` below.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      rmSync(siteRoot, { recursive: true, force: true });
      process.exit(128 + osConstants.signals[signal]);
    });
  }
  let server;
  let browser;
  try {
    const { failures, pages } = await stage(found, siteRoot);
    server = await startStaticServer(siteRoot);
    browser = await chromium.launch();
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const { file, where } of pages) {
      for (const failure of await mount(browser, `${base}/${file}`)) {
        failures.push(`${where}: ${failure}`);
      }
    }
    for (const where of listed) {
      console.log(`check-usage-samples: not run, because it is no complete code: ${where}`);
    }
    for (const failure of [...stale, ...failures]) console.log(`FAIL ${failure}`);
    if (stale.length + failures.length > 0) return 1;
    console.log(`OK check-usage-samples: ${pages.length} sample(s) of ${found.length} page(s).`);
    return 0;
  } finally {
    await browser?.close();
    if (server !== undefined) await stopStaticServer(server);
    await rm(siteRoot, { recursive: true, force: true });
  }
}

await runGuard('check-usage-samples', () => main(process.argv.slice(2)));
