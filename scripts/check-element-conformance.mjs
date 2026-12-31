#!/usr/bin/env node
// Loads scripts/element-conformance/page.html, which sets up every published element from HTML, in
// Chromium, Firefox and WebKit, and checks what each row of rows.mjs says: the element's role and
// accessible name, what its form submits, and that no development check reports anything.
//
// The page has no framework and nothing a bundler provides. Its module imports the packages by name,
// which a browser cannot resolve, so esbuild joins the built `dist/` files into one script, without
// minification and therefore with the development checks. `check:island-conformance` covers import maps.
//
// That every element has a row, in both forms, is `pnpm check:component-contract`, which needs no
// browser. Runs in CI (`.github/workflows/ci.yml`, job `browser-checks`) and on demand as
// `pnpm check:element-conformance`. It needs the three Playwright engines:
// `pnpm exec playwright install chromium firefox webkit`.
//
// `--engine <name>` runs one engine, and `--skip-build` takes the `dist/` that is there.
import { chromium, firefox, webkit } from '@playwright/test';
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { constants as osConstants, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ROWS } from './element-conformance/rows.mjs';
import { startStaticServer, stopStaticServer } from './lib/static-server.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const pageDir = join(repoRoot, 'scripts/element-conformance');
const ENGINES = { chromium, firefox, webkit };

const sectionOf = ({ at, form, tag }) => at ?? `${tag}:${form}`;

async function stage(siteRoot) {
  await build({
    bundle: true,
    entryPoints: [join(pageDir, 'page.js')],
    format: 'esm',
    logLevel: 'warning',
    outfile: join(siteRoot, 'page.js'),
    platform: 'browser',
    plugins: [
      {
        // The packages as @statebloom/ui sees them, itself included: one copy of each.
        name: 'statebloom',
        setup(esbuild) {
          esbuild.onResolve({ filter: /^@statebloom\/(?:view|ui)(?:\/|$)/ }, (args) =>
            args.pluginData === 'resolved'
              ? undefined
              : esbuild.resolve(args.path, {
                  kind: args.kind,
                  pluginData: 'resolved',
                  resolveDir: join(repoRoot, 'packages/ui'),
                })
          );
        },
      },
    ],
  });
  await copyFile(join(pageDir, 'page.html'), join(siteRoot, 'index.html'));
}

/** What a section's form submits, as `name: [values]`. */
const entriesOf = (page, id) =>
  page.evaluate((section) => {
    // oxlint-disable-next-line no-undef -- runs in the browser page
    const form = document.getElementById(section)?.querySelector('form') ?? undefined;
    const entries = {};
    for (const [name, value] of new FormData(form)) (entries[name] ??= []).push(value);
    return entries;
  }, id);

async function checkRow(page, row, failures) {
  const id = sectionOf(row);
  const fail = (what) => failures.push(`${id} <${row.tag}>: ${what}`);
  const section = page.locator(`[id="${id}"]`);
  const scope = row.anywhere ? page.locator('body') : section;
  for (const [role, name, options] of row.roles ?? []) {
    const named = name === undefined ? {} : { exact: true, name };
    const found = await scope
      .getByRole(role, { includeHidden: options?.hidden ?? false, ...named })
      .count();
    if (found !== 1) {
      const which = name === undefined ? role : `${role} named "${name}"`;
      fail(`expected one ${which}, found ${found}. It has:\n${await scope.ariaSnapshot()}`);
    }
  }
  const element = section.locator(row.tag).first();
  if (row.text !== undefined) {
    const text = await element.innerText();
    if (!text.includes(row.text)) fail(`expected the text "${row.text}", found "${text}"`);
  }
  if (row.decorative) {
    const hidden = await element.evaluate(
      (node) =>
        node.closest('[aria-hidden="true"]') !== null ||
        node.querySelector(':scope > [aria-hidden="true"]') !== null
    );
    if (!hidden) fail('expected to be hidden from assistive technology');
  }
}

async function runEngine(name, baseUrl) {
  const browser = await ENGINES[name].launch();
  const failures = [];
  /** Everything the page warned about or threw: the development checks report this way. */
  const reports = [];
  try {
    // The date picker shows its date in the page's locale.
    const page = await browser.newPage({ locale: 'en-US' });
    page.on('console', (message) => {
      if (['error', 'warning', 'assert'].includes(message.type())) reports.push(message.text());
    });
    page.on('pageerror', (error) => reports.push(String(error)));
    page.on('requestfailed', (request) => reports.push(`request failed: ${request.url()}`));
    await page.goto(`${baseUrl}/`);
    // oxlint-disable-next-line no-undef -- runs in the browser page
    await page.waitForFunction(() => window.__ready === true, undefined, { timeout: 15_000 });
    // Rendering is collected, and the name check runs two tasks after that.
    const undefinedTags = await page.evaluate(async () => {
      // oxlint-disable-next-line no-undef -- runs in the browser page
      const elements = [...document.querySelectorAll('*')].filter((e) => e.localName.includes('-'));
      await Promise.all(elements.map((element) => /** @type {any} */ (element).updateComplete));
      for (let task = 0; task < 4; task += 1) await new Promise((done) => setTimeout(done, 20));
      return elements.filter((e) => !e.matches(':defined')).map((e) => e.localName);
    });
    if (undefinedTags.length > 0) failures.push(`never defined: ${undefinedTags.join(', ')}`);

    const sections = new Map();
    for (const row of ROWS) {
      await checkRow(page, row, failures);
      sections.set(sectionOf(row), { ...sections.get(sectionOf(row)), ...row.entries });
    }
    for (const [id, expected] of sections) {
      const entries = await entriesOf(page, id);
      const sorted = (object) => JSON.stringify(Object.entries(object).sort());
      if (sorted(entries) !== sorted(expected)) {
        failures.push(
          `${id}: the form submits ${JSON.stringify(entries)}, expected ${JSON.stringify(expected)}`
        );
      }
    }
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  } finally {
    await browser.close();
  }
  for (const report of reports) failures.push(`the page reported: ${report}`);
  return failures;
}

async function main() {
  const { values } = parseArgs({
    options: { engine: { type: 'string' }, 'skip-build': { type: 'boolean' } },
  });
  const engines = values.engine === undefined ? Object.keys(ENGINES) : [values.engine];
  if (engines.some((engine) => !(engine in ENGINES))) throw new Error(`no engine ${values.engine}`);
  if (!values['skip-build']) {
    const built = spawnSync('pnpm', ['--filter', '@statebloom/ui...', 'run', 'build'], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
    if (built.status !== 0) throw new Error('the build failed');
  }

  const siteRoot = await mkdtemp(join(tmpdir(), 'element-conformance-'));
  // A signal skips the `finally` below.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      rmSync(siteRoot, { recursive: true, force: true });
      process.exit(128 + osConstants.signals[signal]);
    });
  }
  let server;
  try {
    await stage(siteRoot);
    server = await startStaticServer(siteRoot);
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    for (const engine of engines) {
      const failures = await runEngine(engine, baseUrl);
      if (failures.length === 0) {
        console.log(`[element-conformance:${engine}] OK: ${ROWS.length} rows`);
      } else {
        console.error(`[element-conformance:${engine}] FAILED:\n  ${failures.join('\n  ')}`);
        process.exitCode = 1;
      }
    }
  } finally {
    if (server !== undefined) await stopStaticServer(server);
    await rm(siteRoot, { recursive: true, force: true });
  }
}

await main();
