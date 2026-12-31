// scripts/statebloom-guards/lib.mjs — shared plumbing for the StateBloom guards in this directory.
//
// Every guard here runs unchanged in the monorepo and in the exported StateBloom repository: it reads
// only StateBloom paths (packages/, site/, scripts/statebloom-guards/), resolves the repository root
// from its own location, and takes `--root <dir>` so its negative-control tests can point it at a
// fixture tree. Exit codes: 0 clean, 1 violation, 2 the guard could not run (bad usage, a missing
// tool, an empty corpus).

import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgs } from '../lib/cli-args.mjs';

/** The repository root: two levels above this file. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git']);

/**
 * Parses `--name value` options through `parseCliArgs`, so an unknown flag, a positional, a missing
 * or empty value and a flag given as a value are all usage errors.
 * @param {string[]} argv
 * @param {string[]} names  accepted option names, without the leading `--`
 * @returns {Readonly<Record<string, string>>}
 */
export function parseOptions(argv, names) {
  const options = Object.fromEntries(
    names.map((name) => [name, { type: /** @type {const} */ ('string') }])
  );
  return parseCliArgs(options, { argv, errorClass: UsageError }).values;
}

export class UsageError extends Error {}

/** The root a guard scans: `--root` when given, else the repository root. */
export function rootFrom(options) {
  return options.root ? resolve(options.root) : REPO_ROOT;
}

/**
 * Every file under `dirs` (root-relative) whose name passes `accept`, as sorted root-relative
 * paths with `/` separators. Skips node_modules, dist, build, coverage and .git. A missing
 * directory contributes nothing.
 * @param {string} root
 * @param {string[]} dirs
 * @param {(rel: string) => boolean} accept
 */
export function listFiles(root, dirs, accept) {
  const found = [];
  const visit = (abs) => {
    for (const name of readdirSync(abs)) {
      if (SKIP_DIRS.has(name)) continue;
      const path = join(abs, name);
      const st = statSync(path);
      if (st.isDirectory()) visit(path);
      else if (st.isFile()) {
        const rel = relative(root, path).split('\\').join('/');
        if (accept(rel)) found.push(rel);
      }
    }
  };
  for (const dir of dirs) {
    const abs = join(root, dir);
    if (existsSync(abs) && statSync(abs).isDirectory()) visit(abs);
  }
  return [...new Set(found)].sort();
}

/** True for a test or spec source file, which asserts on markup rather than shipping it. */
export const isTestFile = (rel) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel);

/** 1-based line number of `index` in `text`. */
export function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

/**
 * Runs a guard's `main` and exits with its status. Any thrown error exits 2: the guard did not run
 * to a verdict, which must never read as a clean pass or as an ordinary finding.
 * @param {string} name
 * @param {() => number | Promise<number>} main
 */
export async function runGuard(name, main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(
      `${name}: ${error instanceof UsageError ? error.message : (error?.stack ?? error)}`
    );
    process.exitCode = 2;
  }
}
