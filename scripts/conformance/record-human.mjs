#!/usr/bin/env node
// Writes down what a person found, as `human` entries of the conformance records, in one command:
//
//   pnpm run conformance:record --section menu,menubar --check sr-operation,sr-overlay --result pass \
//     --tool "VoiceOver 26.2" --browser "Safari 26.2" --os "macOS 26.2" --platform macOS \
//     --notes "Each item read once."
//
// `--check` takes screen reader checks (sr-reading, sr-operation, sr-overlay, sr-announcements) and
// WCAG criteria (1.4.11). `--result fail` needs `--issue <number>`, the open bug. The entry is made
// against the sources of the working tree, so record it from the checkout whose gallery you used.
// `--platform` is needed for a screen reader check and for an assistive technology of criteria.mjs,
// and `--device` on iOS and Android.
// `--date` defaults to today. A later result for the same check, screen reader and browser replaces it.
// packages/ui/conformance/HUMAN-CHECKLIST.md says what to do for each check.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgsOrExit } from '../lib/cli-args.mjs';
import { entryProblems, mergeEntries, recordPath, sectionIds } from './records.mjs';
import { createSourceIndex, sourceHash } from './source-files.mjs';

const USAGE =
  'Usage: pnpm run conformance:record --section <id>[,<id>...] --check <check>[,<check>...] --result pass|fail|not-applicable|not-tested --tool "<name> <version>" --browser "<name> <version>" --os "<name version>" [--platform Windows|macOS|iOS|Android] [--device "<model>"] --notes "<what you observed>" [--issue <number>] [--date YYYY-MM-DD]';

const { values } = parseCliArgsOrExit(
  Object.fromEntries(
    'browser check date device issue notes os platform result root section tool'
      .split(' ')
      .map((name) => [name, { type: 'string' }])
  ),
  { usage: USAGE }
);
const root = values.root ?? join(dirname(fileURLToPath(import.meta.url)), '../..');

/** `Safari 26.2` as `{ name, version }`: the version is the last word. */
function versioned(text = '') {
  const [, name, version] = /^(.+?)\s+(\S*\d\S*)$/.exec(text.trim()) ?? [];
  return { name, version };
}

const list = (text) => (text ?? '').split(',').filter(Boolean);
const sections = list(values.section);
const known = sectionIds(root);
const problems = sections
  .filter((id) => !known.includes(id))
  .map((id) => `--section: "${id}" is not a gallery section`);
if (sections.length === 0) problems.push('--section names no gallery section');
const checks = list(values.check);
if (checks.length === 0) problems.push('--check names no check');

const index = createSourceIndex(root);
const today = new Date();
const date =
  values.date ??
  [today.getFullYear(), today.getMonth() + 1, today.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
const bySection = new Map();
if (problems.length === 0) {
  for (const section of sections) {
    const hash = sourceHash(root, section, index);
    const entries = checks.map((check) => ({
      check,
      method: 'human',
      tool: versioned(values.tool),
      browser: versioned(values.browser),
      os: values.os,
      ...(values.platform === undefined ? {} : { platform: values.platform }),
      ...(values.device === undefined ? {} : { device: values.device }),
      date,
      result: values.result,
      notes: values.notes,
      ...(values.issue === undefined ? {} : { issue: Number(values.issue) }),
      sourceHash: hash,
    }));
    bySection.set(section, entries);
  }
  problems.push(...[...bySection.values()][0].flatMap(entryProblems));
}
if (problems.length > 0) {
  for (const problem of new Set(problems)) console.error(problem);
  console.error(USAGE);
  process.exitCode = 2;
} else {
  for (const [section, entries] of bySection) {
    mergeEntries(root, section, entries);
    console.log(`${recordPath(root, section)}: ${checks.join(', ')} ${values.result}`);
  }
}
