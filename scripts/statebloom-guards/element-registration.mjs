#!/usr/bin/env node
// scripts/statebloom-guards/element-registration.mjs — no custom-element tag is registered twice.
// `customElements.define()` writes to one page-wide registry, and a second registration of a tag
// throws a DOMException when it runs, not at build time.
//
// Usage: node scripts/statebloom-guards/element-registration.mjs [--root <dir>]   (pnpm run check:element-registration)
// Exit: 0 every tag it reads is registered once; 1 a duplicate; 2 the guard could not run (ast-grep
// missing, or a scan produced no JSON).
//
// Detection is structural (ast-grep), so a tag named in a comment or an unrelated string is not a
// registration. Two call shapes are registration sites, each scanned in .ts and .tsx:
//   customElements.define('x-foo', Foo)   @statebloom/lint-preset's custom-element-registration rule
//   defineElement('x-foo', Foo)           @statebloom/view's registration authority (ADR-0006 §2)
// Of these only a literal tag is compared: a helper's own body that forwards a variable has no tag.
// The elements of packages/view and packages/ui take their tag from their `define…()` function, as a
// parameter with a `resolveTag('name')` default or a `${prefix}-name` template, so their tags come
// from the reader in scripts/gen-element-manifests.mjs, which fails on a tag it cannot evaluate. A
// literal call it already read is not counted again.
// The cross-site comparison is the lint preset's bin/find-duplicate-tags.jq logic, done here in
// JavaScript so the guard needs no jq. Test and spec files are skipped: they re-register elements
// defensively for isolated test runs.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  ELEMENT_PACKAGES,
  readPackageSources,
  scanRegistrations,
} from '../gen-element-manifests.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { parseOptions, REPO_ROOT, rootFrom, runGuard } from './lib.mjs';

const RULES = join(REPO_ROOT, 'packages/statebloom-lint-preset/rules');
const GLOBS = [
  '!**/node_modules/**',
  '!**/dist/**',
  '!**/build/**',
  '!**/*.test.ts',
  '!**/*.test.tsx',
  '!**/*.spec.ts',
  '!**/*.spec.tsx',
];

/** The ast-grep binary: the workspace's own, else whatever is on PATH. */
function astGrep() {
  const local = join(REPO_ROOT, 'node_modules/.bin/ast-grep');
  return existsSync(local) ? local : 'ast-grep';
}

/** Every scan this guard merges, as ast-grep argument lists. */
function scans() {
  const globs = GLOBS.flatMap((g) => ['--globs', g]);
  return [
    ['scan', '-r', join(RULES, 'custom-element-registration.yml'), '--json', ...globs, '.'],
    ['scan', '-r', join(RULES, 'custom-element-registration.tsx.yml'), '--json', ...globs, '.'],
    ...['defineElement($TAG, $CLASS)', 'defineElement($TAG, $CLASS, $OPTIONS)'].flatMap((pattern) =>
      ['ts', 'tsx'].map((lang) => ['run', '-p', pattern, '--lang', lang, '--json', ...globs, '.'])
    ),
  ];
}

/** The registrations of the view and ui elements under `root`, as `{ file, line, tag }`. */
function elementSites(root) {
  const sources = ELEMENT_PACKAGES.filter((pkg) =>
    existsSync(join(root, 'packages', pkg, 'src'))
  ).flatMap((pkg) =>
    readPackageSources(root, pkg).map(({ path, text }) => ({
      path: `packages/${pkg}/${path}`,
      text,
    }))
  );
  return scanRegistrations(sources).map(({ path, line, tag }) => ({ file: path, line, tag }));
}

/**
 * The ast-grep matches whose tag is a literal, as `{ file, line, tag }`.
 * @param {{ file: string, range: { start: { line: number } }, metaVariables: { single: { TAG?: { text: string } } } }[]} matches
 */
function literalSites(matches) {
  return matches.flatMap((match) => {
    const literal = /^(["'`])((?:(?!\$\{).)*)\1$/.exec(
      match.metaVariables?.single?.TAG?.text ?? ''
    );
    if (literal === null) return [];
    const file = match.file.replace(/^\.\//, '');
    return [{ file, line: match.range.start.line + 1, tag: literal[2] }];
  });
}

/** The tags registered more than once among `sites`, sorted, each with its files. */
export function findDuplicates(sites) {
  const byTag = new Map();
  for (const s of sites) byTag.set(s.tag, [...(byTag.get(s.tag) ?? []), s.file]);
  return [...byTag]
    .filter(([, files]) => files.length > 1)
    .map(([tag, files]) => ({ tag, files: [...new Set(files)].sort() }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
}

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const bin = astGrep();
  const matches = [];
  for (const args of scans()) {
    const result = spawnSync(bin, args, {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error) {
      console.error(
        `element-registration: cannot run ast-grep (${result.error.message}); run 'pnpm install'.`
      );
      return 2;
    }
    let parsed;
    try {
      parsed = JSON.parse(result.stdout);
    } catch {
      parsed = undefined;
    }
    // ast-grep exits 1 on zero matches, so the exit status says nothing; the JSON array does.
    if (!Array.isArray(parsed)) {
      console.error(
        `element-registration: ast-grep ${args.slice(0, 3).join(' ')} produced no JSON array; the scan did not run.\n${result.stderr}`
      );
      return 2;
    }
    matches.push(...parsed);
  }
  const elements = elementSites(root);
  const read = new Set(elements.map(({ file, line }) => `${file}:${line}`));
  const sites = [
    ...elements,
    ...literalSites(matches).filter(({ file, line }) => !read.has(`${file}:${line}`)),
  ];
  const duplicates = findDuplicates(sites);
  if (duplicates.length > 0) {
    console.log('FAIL element-registration: duplicate custom-element tag name(s):');
    for (const d of duplicates)
      console.log(`  - tag ${d.tag} registered in: ${d.files.join(', ')}`);
    console.log(
      '     Every customElements.define()/defineElement() tag must be unique. Rename one.'
    );
    return 1;
  }
  console.log(
    `OK element-registration: no duplicate tag names (${sites.length} registration site(s) checked).`
  );
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('element-registration', () => main(process.argv.slice(2)));
