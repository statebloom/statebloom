#!/usr/bin/env node
// scripts/statebloom-guards/removed-exports.mjs — hold packages/view/removed-exports.json to the changelogs.
// `statebloom-help <oldName>` answers from that table for an export that a release removed or renamed, so an
// entry without a row leaves whoever asks for the old name without an answer (ADR-0040, Decision 2).
//
// Usage: node scripts/statebloom-guards/removed-exports.mjs [--root <dir>]   (pnpm run check:removed-exports)
// Exit: 0 clean; 1 an entry and the table differ; 2 the guard could not run.
//
// Reads each `packages/*/CHANGELOG.md` and each pending changeset for the two forms that
// .changeset/README.md gives:
//     Removed export: `oldName` from `@statebloom/view`.
//     Renamed export: `oldName` from `@statebloom/view` to `newName` from `@statebloom/view`.
// Each needs a row with that name, import path and replacement, the version of the changelog section, and the
// `Migration:` sentence of the entry. The version of a pending changeset is not known yet, so its row only has
// to name one later than the current version of the package. A row needs an entry too.
// Remedy: add or correct the row the message names.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles, parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

const TABLE = 'packages/view/removed-exports.json';
const MARK = /\b(?:Removed|Renamed) export:/g;
const NAMED = '`([\\w$]+)` from `(@statebloom/[\\w/-]+)`';
const REMOVED = new RegExp(`^Removed export: ${NAMED}`);
const RENAMED = new RegExp(`^Renamed export: ${NAMED} to ${NAMED}`);

/** @typedef {{ name: string, importPath: string }} Export */
/** @typedef {Export & { migration: string, replacement?: Export, version: string }} Row */
/** @typedef {{ file: string, text: string, version?: string }} Entry `version` is absent while pending */

/** The entries of a changelog: the list items of each version's section. @returns {Entry[]} */
function changelogEntries(file, text) {
  return text
    .split(/^## /m)
    .slice(1)
    .flatMap((section) => {
      const version = section.split('\n', 1)[0].trim();
      return section
        .split(/^- /m)
        .slice(1)
        .map((item) => ({ file, text: item, version }));
    });
}

/** @param {string} root @returns {Entry[]} */
function readEntries(root) {
  const changelogs = listFiles(root, ['packages'], (rel) =>
    /^packages\/[^/]+\/CHANGELOG\.md$/.test(rel)
  );
  const pending = existsSync(join(root, '.changeset'))
    ? readdirSync(join(root, '.changeset')).filter(
        (file) => file.endsWith('.md') && file !== 'README.md'
      )
    : [];
  return [
    ...changelogs.flatMap((file) => changelogEntries(file, readFileSync(join(root, file), 'utf8'))),
    ...pending.map((name) => {
      const file = `.changeset/${name}`;
      return { file, text: readFileSync(join(root, file), 'utf8') };
    }),
  ];
}

/** `a` is a later version than `b`. */
const isLater = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;

/** The version of the package that has `importPath`. */
function currentVersion(root, importPath) {
  const manifest = join(root, 'packages', importPath.split('/')[1], 'package.json');
  if (!existsSync(manifest)) throw new UsageError(`no package has ${importPath}.`);
  return JSON.parse(readFileSync(manifest, 'utf8')).version;
}

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  if (!existsSync(join(root, TABLE))) throw new UsageError(`${TABLE} is missing.`);
  /** @type {Row[]} */
  const rows = JSON.parse(readFileSync(join(root, TABLE), 'utf8'));
  const findings = [];
  const matched = new Set();
  let marks = 0;
  for (const { file, text, version } of readEntries(root)) {
    const entry = text.replaceAll(/\s+/g, ' ').trim();
    const migration = /\bMigration: (.*)$/.exec(entry)?.[1];
    for (const { index } of entry.matchAll(MARK)) {
      marks++;
      const mark = entry.slice(index);
      const found = RENAMED.exec(mark) ?? REMOVED.exec(mark);
      if (found === null || (found[3] === undefined && mark.startsWith('Renamed'))) {
        findings.push(
          `${file}: cannot read "${mark.slice(0, 80)}". .changeset/README.md has the form.`
        );
        continue;
      }
      const [, name, importPath, newName, newPath] = found;
      const row = rows.find((each) => each.name === name && each.importPath === importPath);
      if (row === undefined) {
        findings.push(`${file}: \`${name}\` from \`${importPath}\` has no row in ${TABLE}.`);
        continue;
      }
      matched.add(row);
      const expect = (field, expected) => {
        if (JSON.stringify(row[field]) === JSON.stringify(expected)) return;
        findings.push(
          `${TABLE}: "${field}" must be ${JSON.stringify(expected) ?? 'absent'} for ${name}, as ${file} says.`
        );
      };
      expect('replacement', newName && { name: newName, importPath: newPath });
      expect('migration', migration);
      if (version !== undefined) expect('version', version);
      else if (!isLater(row.version, currentVersion(root, importPath))) {
        const current = currentVersion(root, importPath);
        findings.push(
          `${TABLE}: the version of ${name} must be later than ${current}: ${file} is pending.`
        );
      }
    }
  }
  for (const row of rows) {
    if (!matched.has(row)) findings.push(`${TABLE}: no changelog entry marks ${row.name}.`);
  }
  for (const finding of findings) console.log(`FAIL ${finding}`);
  if (findings.length > 0) return 1;
  console.log(`OK removed-exports: ${marks} in the changelogs, ${rows.length} in ${TABLE}.`);
  return 0;
}

await runGuard('removed-exports', () => main(process.argv.slice(2)));
