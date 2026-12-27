#!/usr/bin/env node
// scripts/statebloom-guards/size-budget.mjs — hold each budgeted package entry point to its gzip
// budget. A package's budgets are in its `size-budget.json` (`packages/view/size-budget.json`,
// `packages/ui/size-budget.json`, `packages/local-first/size-budget.json`,
// `packages/router/size-budget.json`):
// `{ "entries": { "<key>": <gzip bytes>, … } }`. A key is an exports subpath (`"./view"`), which
// budgets the whole entry point, or a subpath and one of its exports (`".#createStore"`).
//
// Usage: node scripts/statebloom-guards/size-budget.mjs [--root <dir>]   (pnpm run check:size-budget)
// Exit: 0 every entry within its budget; 1 an entry over budget, or so far under it that the budget
//       no longer binds; 2 the check could not run (a missing built entry, a malformed budget file,
//       a subpath the package does not export, an export the entry point does not have).
// Needs the budgeted packages built
// (`pnpm --filter @statebloom/ui... --filter @statebloom/local-first... --filter @statebloom/router...
// build`): it measures their `dist/` files.
//
// What is measured, defined here once (the view README and DESIGN.md say the same): the file the
// package's `exports` map resolves the subpath to (its `default` condition) is bundled by esbuild for
// the browser as one ES module with nothing external (so `lit-html`, `motion` and the
// `@statebloom/view` entries a `@statebloom/ui` module imports are counted), minified,
// `import.meta.env.DEV` false and `PROD` true as in a production build; the size is that output
// gzipped at level 9. For a key that names an export, the bundled module is only
// `export { <name> } from '<that file>'`: what an application that imports just that name ships.
// A stylesheet (`"./styles.css"`) is minified by esbuild and gzipped the same way.
//
// Rules: the size may not exceed the budget (remedy: cut the bytes, or raise the budget in the same
// change and say why). The budget may not exceed the size by more than 10%, so it keeps constraining
// growth (remedy: lower the entry's budget to the suggested value, which is the size plus 5%, rounded
// up to 50 bytes).

import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

/** The packages with budgets, each a `size-budget.json` beside its `package.json`. */
const BUDGET_FILES = [
  'packages/view/size-budget.json',
  'packages/ui/size-budget.json',
  'packages/local-first/size-budget.json',
  'packages/router/size-budget.json',
];
/** The budget may exceed the measured size by at most this fraction of the size. */
export const MAX_SLACK = 0.1;
/** A suggested replacement budget leaves this fraction of headroom above the size. */
const SUGGESTED_HEADROOM = 0.05;
const ROUND_TO = 50;

/**
 * The `exports` subpath of a budget key, and the export it names if it has a `#<name>` part.
 * @param {string} key
 * @returns {{ subpath: string, name: string | undefined }}
 */
export function splitBudgetKey(key) {
  const hash = key.indexOf('#');
  if (hash === -1) return { subpath: key, name: undefined };
  return { subpath: key.slice(0, hash), name: key.slice(hash + 1) };
}

/**
 * The budgets in a budget file's text, keyed as the header describes; each a positive integer, or a
 * thrown `UsageError` naming `file`.
 * @param {string} text
 * @param {string} file
 * @returns {Map<string, number>}
 */
export function parseBudget(text, file) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new UsageError(`${file} is not valid JSON: ${error.message}`);
  }
  const entries = data?.entries;
  if (entries === null || typeof entries !== 'object' || Array.isArray(entries)) {
    throw new UsageError(`${file}: "entries" must map budget keys to gzip byte budgets.`);
  }
  const budgets = new Map(Object.entries(entries));
  if (budgets.size === 0) throw new UsageError(`${file}: "entries" names no entry point.`);
  for (const [key, bytes] of budgets) {
    const { subpath, name } = splitBudgetKey(key);
    if (subpath !== '.' && !subpath.startsWith('./')) {
      throw new UsageError(`${file}: "${key}" is not an exports subpath ("." or "./…").`);
    }
    if (name !== undefined && !/^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u.test(name)) {
      throw new UsageError(`${file}: "${key}" does not name an export after "#".`);
    }
    if (!Number.isInteger(bytes) || bytes <= 0) {
      throw new UsageError(`${file}: the budget of "${key}" must be a positive integer.`);
    }
  }
  return budgets;
}

/**
 * The package-relative file an `exports` map resolves `subpath` to (the `default` condition),
 * matching an exact key first and then a single-`*` pattern; `undefined` when none matches.
 * @param {Record<string, unknown>} exportsMap
 * @param {string} subpath
 */
export function resolveExport(exportsMap, subpath) {
  const targetOf = (value) => (typeof value === 'string' ? value : value?.default);
  if (subpath in exportsMap) return targetOf(exportsMap[subpath]);
  for (const [pattern, value] of Object.entries(exportsMap)) {
    const [prefix, suffix, ...rest] = pattern.split('*');
    if (suffix === undefined || rest.length > 0) continue;
    if (!subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue;
    const match = subpath.slice(prefix.length, subpath.length - suffix.length);
    return targetOf(value)?.replaceAll('*', () => match);
  }
  return undefined;
}

/** The budget to record for a measured size: the size plus 5%, rounded up to 50 bytes. */
export function suggestedBudget(measured) {
  return Math.ceil((measured * (1 + SUGGESTED_HEADROOM)) / ROUND_TO) * ROUND_TO;
}

/**
 * Compares a measured gzip size with the budget. `where` names the budget in the message, e.g.
 * `"./view" in packages/view/size-budget.json`.
 * @param {number} measured
 * @param {number} budget
 * @param {string} where
 * @returns {{ ok: boolean, message: string }}
 */
export function evaluateBudget(measured, budget, where) {
  const fmt = (n) => n.toLocaleString('en-US');
  const diff = measured - budget;
  if (diff > 0) {
    return {
      ok: false,
      message: `over budget: ${fmt(measured)} bytes gzip, budget ${fmt(budget)}, ${fmt(diff)} over. Cut bytes, or raise ${where} and justify it.`,
    };
  }
  if (budget > measured * (1 + MAX_SLACK)) {
    return {
      ok: false,
      message: `budget too loose: ${fmt(measured)} bytes gzip, budget ${fmt(budget)}, ${fmt(-diff)} under (more than ${MAX_SLACK * 100}%). Lower ${where} to ${fmt(suggestedBudget(measured))}.`,
    };
  }
  return {
    ok: true,
    message: `${fmt(measured)} bytes gzip, budget ${fmt(budget)}, ${fmt(-diff)} under.`,
  };
}

/**
 * The minified production bundle of the entry `file`, as described in the header. `options` adds to
 * the esbuild options (the benchmark count gate bundles a development build and a planted one).
 * @param {string} file
 * @param {import('esbuild').BuildOptions} [options]
 */
export async function bundleEntry(file, options = {}) {
  return bundle({ entryPoints: [file], ...options });
}

/** The bundle of an application that imports only `name` from `file`; `undefined` if it has none. */
async function bundleExport(file, name) {
  const stdin = {
    contents: `export { ${name} } from ${JSON.stringify(`./${basename(file)}`)};`,
    resolveDir: dirname(file),
  };
  try {
    return await bundle({ stdin });
  } catch (error) {
    const missing = error.errors?.some(
      (e) => e.location?.file === '<stdin>' && e.text.startsWith('No matching export')
    );
    if (missing) return undefined;
    throw error;
  }
}

/** @param {import('esbuild').BuildOptions} options */
async function bundle(options) {
  const { outputFiles } = await build({
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'browser',
    logLevel: 'silent',
    define: { 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true' },
    ...options,
    write: false,
  });
  return outputFiles[0].contents;
}

export const gzipSize = (contents) => gzipSync(contents, { level: 9 }).length;

async function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  let failed = false;
  for (const budgetFile of BUDGET_FILES) {
    const file = join(root, budgetFile);
    if (!existsSync(file)) throw new UsageError(`${budgetFile} is missing.`);
    const packageDir = dirname(budgetFile);
    const manifest = JSON.parse(readFileSync(join(root, packageDir, 'package.json'), 'utf8'));
    for (const [key, budget] of parseBudget(readFileSync(file, 'utf8'), budgetFile)) {
      const { subpath, name } = splitBudgetKey(key);
      const target = resolveExport(manifest.exports ?? {}, subpath);
      if (target === undefined) {
        throw new UsageError(`${budgetFile}: ${manifest.name} exports no "${subpath}".`);
      }
      const entry = join(packageDir, target);
      if (!existsSync(join(root, entry))) {
        throw new UsageError(`${entry} is missing; build ${manifest.name} first.`);
      }
      const contents =
        name === undefined
          ? await bundleEntry(join(root, entry))
          : await bundleExport(join(root, entry), name);
      if (contents === undefined) {
        throw new UsageError(
          `${budgetFile}: ${manifest.name} "${subpath}" has no export "${name}".`
        );
      }
      const where = `"${key}" in ${budgetFile}`;
      const { ok, message } = evaluateBudget(gzipSize(contents), budget, where);
      const specifier = subpath === '.' ? manifest.name : `${manifest.name}/${subpath.slice(2)}`;
      const label = name === undefined ? specifier : `${specifier}#${name}`;
      (ok ? console.log : console.error)(`size-budget: ${label}: ${message}`);
      if (!ok) failed = true;
    }
  }
  return failed ? 1 : 0;
}

if (isEntryPoint(import.meta.url)) await runGuard('size-budget', () => main(process.argv.slice(2)));
