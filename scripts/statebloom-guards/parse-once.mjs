#!/usr/bin/env node
// scripts/statebloom-guards/parse-once.mjs — parse once, then carry the parsed type: an id field or
// parameter is a branded type, not a raw `string` (`fooId: string`, `fooIds?: readonly string[]`,
// `FOO_ID: string`).
//
// Usage: node scripts/statebloom-guards/parse-once.mjs [--root <dir>]   (pnpm run check:parse-once)
// Exit: 0 clean; 1 a violation; 2 the guard could not run (no StateBloom package sources found).
//
// Scans the src/ tree of every StateBloom package (a packages/* directory whose package.json names
// an @statebloom/* package, or statebloom-lint-preset / create-statebloom), tests excluded. A boundary
// that deliberately carries an id as a plain string (a postMessage protocol, a display-only DTO)
// opts out on that line with `// parse-once-exempt: <reason>`.
// The other half of the principle, no `as any`, is oxlint's typescript/no-explicit-any, configured in
// @statebloom/lint-preset's oxlint preset.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { isTestFile, listFiles, parseOptions, rootFrom, runGuard } from './lib.mjs';

// A name ending in `Id`/`Ids` (or `_ID`/`_IDS`), optional or not, typed as a string or a list of them.
const RAW_ID =
  /(?:[a-z]+Ids?|[A-Z]+_IDS?)\??\s*:\s*(?:(?:readonly\s+)?string\b|(?:Readonly)?(?:Array|Set)<string>)/;
const EXEMPT = 'parse-once-exempt';

/** The src/ directories of the StateBloom packages under `<root>/packages`. */
export function statebloomSourceRoots(root) {
  const packages = join(root, 'packages');
  if (!existsSync(packages)) return [];
  return readdirSync(packages)
    .filter((dir) => {
      const manifest = join(packages, dir, 'package.json');
      if (!existsSync(manifest)) return false;
      const { name = '' } = JSON.parse(readFileSync(manifest, 'utf8'));
      return (
        name.startsWith('@statebloom/') ||
        name === 'statebloom-lint-preset' ||
        name === 'create-statebloom'
      );
    })
    .sort()
    .map((dir) => `packages/${dir}/src`);
}

/** Raw-string id declarations in one file: `{ line, text }`. */
export function findRawIds(source) {
  const hits = [];
  source.split('\n').forEach((text, i) => {
    if (RAW_ID.test(text) && !text.includes(EXEMPT)) hits.push({ line: i + 1, text: text.trim() });
  });
  return hits;
}

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const roots = statebloomSourceRoots(root);
  const files = listFiles(root, roots, (rel) => /\.[cm]?[jt]sx?$/.test(rel) && !isTestFile(rel));
  if (files.length === 0) {
    console.error(
      'parse-once: no StateBloom package sources found under packages/*/src; refusing to report green.'
    );
    return 2;
  }
  let count = 0;
  for (const rel of files) {
    for (const hit of findRawIds(readFileSync(join(root, rel), 'utf8'))) {
      console.log(`FAIL ${rel}:${hit.line}: raw string id: ${hit.text}`);
      count += 1;
    }
  }
  if (count > 0) {
    console.log(
      `FAIL parse-once: ${count} raw string id(s). Use a branded id type, or mark a deliberate`
    );
    console.log(`     wire boundary with \`// ${EXEMPT}: <reason>\`.`);
    return 1;
  }
  console.log(
    `OK parse-once: no raw string ids in ${files.length} file(s) across ${roots.length} package(s).`
  );
  return 0;
}

if (isEntryPoint(import.meta.url)) await runGuard('parse-once', () => main(process.argv.slice(2)));
