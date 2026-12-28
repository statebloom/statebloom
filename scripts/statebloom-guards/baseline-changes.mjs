#!/usr/bin/env node
// scripts/statebloom-guards/baseline-changes.mjs — what newer `web-features` data says differently
// about the features StateBloom has decided something about: those of the ledger, the watch list, the
// exceptions and adrs/0011-baseline-support-floor.md (every feature id the ADR writes in backticks).
// The pinned data ages, so .github/workflows/baseline-data.yml runs this each week against the newest.
//
// Usage: node scripts/statebloom-guards/baseline-changes.mjs --newest <data.json> [--pinned <data.json>] [--root <dir>]
//   --newest  the data.json of the newest `web-features`
//   --pinned  the data.json to compare it with (default: the installed one)
//   --root    where the lists and the ADR are (default: the repository root)
// Exit: 0 no change; 1 a change; 2 the comparison could not run.

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

const ADR = 'adrs/0011-baseline-support-floor.md';
const LISTS = ['baseline-fallback-expiries', 'baseline-watch', 'baseline-exceptions'].map(
  (name) => `scripts/statebloom-guards/${name}.tsv`
);

/** The feature ids of the lists, and the backticked words of the ADR that either data names. */
function decided(root, pinned, newest) {
  const ids = new Set();
  for (const rel of LISTS) {
    if (!existsSync(join(root, rel))) continue;
    for (const line of readFileSync(join(root, rel), 'utf8').split('\n')) {
      if (line !== '' && !line.startsWith('#')) ids.add(line.split('\t')[0]);
    }
  }
  for (const [, word] of readFileSync(join(root, ADR), 'utf8').matchAll(/`([a-z0-9._-]+)`/g)) {
    if (Object.hasOwn(pinned, word) || Object.hasOwn(newest, word)) ids.add(word);
  }
  return [...ids].sort();
}

function statusOf(feature) {
  if (feature === undefined) return 'absent';
  if (feature.kind !== 'feature') return feature.kind;
  const { baseline, baseline_low_date: low } = feature.status;
  if (baseline === false) return 'limited';
  return `${baseline === 'high' ? 'widely' : 'newly'} since ${low}`;
}

function main(argv) {
  const options = parseOptions(argv, ['root', 'pinned', 'newest']);
  if (!options.newest) throw new UsageError('--newest <data.json> is required');
  const root = rootFrom(options);
  const [pinned, newest] = [
    options.pinned
      ? resolve(options.pinned)
      : createRequire(import.meta.url).resolve('web-features/data.json'),
    resolve(options.newest),
  ].map((file) => JSON.parse(readFileSync(file, 'utf8')).features);
  const ids = decided(root, pinned, newest);
  const changes = ids
    .map((id) => ({ id, was: statusOf(pinned[id]), is: statusOf(newest[id]) }))
    .filter(({ was, is }) => was !== is);
  if (changes.length === 0) {
    console.log(`OK baseline-changes: no change in ${ids.length} feature(s).`);
    return 0;
  }
  for (const { id, was, is } of changes) console.log(`CHANGED ${id}: ${was} -> ${is}`);
  console.log(
    `FAIL baseline-changes: ${changes.length} of ${ids.length} feature(s) changed. Update \`web-features\`, then the`
  );
  console.log(`code, the lists or ${ADR} that the change concerns.`);
  return 1;
}

if (isEntryPoint(import.meta.url))
  await runGuard('baseline-changes', () => main(process.argv.slice(2)));
