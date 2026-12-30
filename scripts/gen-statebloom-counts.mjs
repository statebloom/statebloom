#!/usr/bin/env node
// scripts/gen-statebloom-counts.mjs — stamp the numbers StateBloom's docs quote into their
// `<!-- generated:NAME -->…<!-- /generated:NAME -->` regions, from the sources of those numbers:
//   - `exports`: the documented export count (total and per package), from
//     `packages/view/help-exports.json`, the index `site/scripts/gen-api-reference.mjs` writes from
//     the packages' barrels, so it must run after `gen:api`. Stamped into `site/public/llms.txt` and
//     both copies of the StateBloom skill (`packages/view/skills/statebloom/SKILL.md` and the scaffold
//     template's copy under `packages/create-statebloom/template/.agents/skills/statebloom/`).
//   - `view-entry-budget`: the gzip budget in bytes of the `@statebloom/view` root entry, from the `.`
//     entry of `packages/view/size-budget.json`, the budget the README's "Size budget" section quotes
//     (`pnpm check:size-budget` measures the bundle against it; this script only copies the number). Stamped into `packages/view/README.md`.
// Run as `gen:counts` in `site/` (so `node scripts/check-statebloom-generated.mjs --write` covers it
// and `check-statebloom-generated` compares the result to the committed files). A region the file
// lacks is an error; a number is never edited by hand.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stampRegions } from './lib/statebloom-generated.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), 'utf8'));

/** `@statebloom/view/signals` -> `@statebloom/view`. */
const packageOf = (importPath) =>
  importPath.match(/^(@[^/]+\/[^/]+|[^/@][^/]*)/)?.[1] ?? importPath;

const exportsIndex = readJson('packages/view/help-exports.json').exports;
const perPackage = new Map();
for (const { importPath } of exportsIndex) {
  const name = packageOf(importPath);
  perPackage.set(name, (perPackage.get(name) ?? 0) + 1);
}
const breakdown = [...perPackage]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([name, count]) => `\`${name}\` ${count}`)
  .join(', ');
const exportsText = `${exportsIndex.length} documented exports (${breakdown})`;

const budgetBytes = readJson('packages/view/size-budget.json').entries['.'];
const budgetText = budgetBytes.toLocaleString('en-US');

/** @type {[string, Record<string, string>][]} */
const targets = [
  ['site/public/llms.txt', { exports: exportsText }],
  ['packages/view/skills/statebloom/SKILL.md', { exports: exportsText }],
  [
    'packages/create-statebloom/template/.agents/skills/statebloom/SKILL.md',
    { exports: exportsText },
  ],
  ['packages/view/README.md', { 'view-entry-budget': budgetText }],
];
for (const [rel, values] of targets) {
  const file = join(root, rel);
  const before = readFileSync(file, 'utf8');
  const after = stampRegions(before, values, rel);
  if (after !== before) writeFileSync(file, after, 'utf8');
  console.log(`OK stamped ${Object.keys(values).join(', ')} into ${rel}`);
}
