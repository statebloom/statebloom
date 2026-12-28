#!/usr/bin/env node
// scripts/check-statebloom-prose.mjs: fail when StateBloom's published prose (package READMEs, site
// pages, guides, ADRs, the repository README and CONTRIBUTING) gets worse on the tells readers
// associate with machine-written text: em-dash density and a few boilerplate constructions, among
// them the rhetorical contrast "X, not Y" (rule `x-not-y`; a contrast whose "not" side is code is
// an identifier correction and passes, and ADRs are exempt). The agent guide, the skills, llms.txt,
// the site's glossary modules and the doc comments of `packages/*/src` are checked for that one rule
// only, at zero.
//
// It also fails when a shipped doc names a file or a `just` recipe the repository does not have
// (scripts/lib/statebloom-doc-refs.mjs), against its own baseline of known misses, which only shrinks.
//
// Usage: node scripts/check-statebloom-prose.mjs [--report] [--update-baseline] [--root DIR] [--baseline FILE] [--refs-baseline FILE]
//   (default)           print each violation as `file: summary` followed by `file:line: [rule] text`
//   --report            also list every file with its density and every finding with its line
//   --update-baseline   lower the baseline ceilings to the current measurements, drop entries of files
//                       that are gone, never raise one and never add a file; creates the baseline
//                       from the current measurements when it does not exist yet. The references
//                       baseline loses the entries that are fixed and gains none.
// Exit: 0 clean; 1 violations; 2 bad usage or a missing baseline.
//
// The rule, the threshold for new files and the measured numbers behind it are recorded in
// the project's code-quality standards. The monorepo runs this as
// `statebloom-prose-check`; the exported repository runs it as `pnpm run check:prose`.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  baselineFrom,
  CONTRAST_RULES,
  contrastCorpusOf,
  corpusOf,
  evaluate,
  findingLines,
  lowerBaseline,
  measure,
  NEW_FILE_MAX_PER_1000,
} from './lib/statebloom-prose.mjs';
import {
  describeViolation,
  evaluateReferences,
  lowerReferenceBaseline,
  missingReferences,
  referenceContext,
  referenceKeys,
} from './lib/statebloom-doc-refs.mjs';

const BASELINE_REL = 'scripts/statebloom-prose-baseline.json';
const REFS_BASELINE_REL = 'scripts/statebloom-doc-refs-baseline.json';
// Shipped docs that are not prose-checked but name files and recipes: the scaffold's own pages.
const EXTRA_REFERENCE_DOCS = [
  'packages/create-statebloom/template/README.md',
  'packages/create-statebloom/template/AGENTS.md',
  'packages/create-statebloom/template-app/README.md',
];
// A violating file with more em-dash lines than this lists the first ones and counts the rest.
const MAX_DASH_LINES_LISTED = 30;

function usage(msg) {
  console.error(`check-statebloom-prose: ${msg}`);
  console.error(
    'usage: node scripts/check-statebloom-prose.mjs [--report] [--update-baseline] [--root DIR] [--baseline FILE] [--refs-baseline FILE]'
  );
  return 2;
}

const serialize = (baseline) => `${JSON.stringify(baseline, null, 2)}\n`;

// The references the shipped docs make that nothing satisfies, judged against their baseline.
function checkReferences({ root, texts, refsBaselinePath, update }) {
  const context = referenceContext(root);
  const docs = new Map(texts);
  for (const rel of EXTRA_REFERENCE_DOCS) {
    if (existsSync(join(root, rel))) docs.set(rel, readFileSync(join(root, rel), 'utf8'));
  }
  const misses = new Map(
    [...docs].map(([key, text]) => [key, missingReferences(key, text, context)])
  );
  let baseline = {};
  if (existsSync(refsBaselinePath)) {
    baseline = JSON.parse(readFileSync(refsBaselinePath, 'utf8')).references ?? {};
  } else if (update) {
    baseline = referenceKeys(misses);
  }
  if (update) {
    const next = lowerReferenceBaseline(misses, baseline);
    const text = serialize({ references: next });
    if (!existsSync(refsBaselinePath) || readFileSync(refsBaselinePath, 'utf8') !== text) {
      writeFileSync(refsBaselinePath, text);
      console.error(`check-statebloom-prose: wrote ${refsBaselinePath}`);
    }
    baseline = next;
  }
  return evaluateReferences(misses, baseline);
}

function main(argv) {
  let report = false;
  let update = false;
  let root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  let baselinePath;
  let refsBaselinePath;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--report') report = true;
    else if (a === '--update-baseline') update = true;
    else if (a === '--root' || a === '--baseline' || a === '--refs-baseline') {
      const v = argv[++i];
      if (v === undefined) return usage(`${a} needs a value`);
      if (a === '--root') root = resolve(v);
      else if (a === '--baseline') baselinePath = resolve(v);
      else refsBaselinePath = resolve(v);
    } else return usage(`unknown argument ${a}`);
  }
  baselinePath ??= join(root, BASELINE_REL);
  refsBaselinePath ??= join(root, REFS_BASELINE_REL);

  const corpus = corpusOf(root);
  if (corpus.size === 0) return usage(`no prose files found under ${root}`);
  const texts = new Map([...corpus].map(([key, abs]) => [key, readFileSync(abs, 'utf8')]));
  const measurements = [...texts].map(([key, text]) => measure(key, text));
  // Doc comments, skills and the like: only the contrast rule applies, and they are not part of
  // the references check.
  const contrastTexts = new Map(
    [...contrastCorpusOf(root)]
      .filter(([key]) => !texts.has(key))
      .map(([key, abs]) => [key, readFileSync(abs, 'utf8')])
  );
  for (const [key, text] of contrastTexts) measurements.push(measure(key, text, CONTRAST_RULES));
  const sources = new Map([...texts, ...contrastTexts]);

  let baseline;
  if (existsSync(baselinePath)) {
    try {
      baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
    } catch (e) {
      return usage(`${baselinePath} is not valid JSON: ${e.message}`);
    }
    if (typeof baseline?.files !== 'object' || baseline.files === null) {
      return usage(`${baselinePath} has no "files" object`);
    }
  } else if (!update) {
    return usage(`${baselinePath} does not exist; create it with --update-baseline`);
  }

  if (update) {
    const next =
      baseline === undefined ? baselineFrom(measurements) : lowerBaseline(baseline, measurements);
    const nextText = serialize(next);
    if (baseline === undefined || nextText !== serialize(baseline)) {
      mkdirSync(dirname(baselinePath), { recursive: true });
      writeFileSync(baselinePath, nextText);
      console.error(`check-statebloom-prose: wrote ${baselinePath}`);
    } else {
      console.error('check-statebloom-prose: baseline already at the current measurements');
    }
    baseline = next;
  }

  const violations = evaluate(measurements, baseline);

  if (report) {
    for (const m of measurements) {
      const entry = baseline.files[m.path];
      const limit = entry
        ? `ceiling ${entry.per1000.toFixed(2)}`
        : `limit ${NEW_FILE_MAX_PER_1000.toFixed(2)}`;
      console.log(
        `${m.path}: ${m.emDashes} em-dashes, ${m.words} words, ${m.per1000.toFixed(2)} per 1,000 (${limit}), ${m.hits.length} pattern hit(s)`
      );
      for (const line of findingLines(m, sources.get(m.path))) console.log(`  ${line}`);
    }
  }

  for (const v of violations) {
    console.log(`${v.path}: ${v.message}`);
    const m = measurements.find((x) => x.path === v.path);
    if (m === undefined || report) continue;
    if (v.kind === 'em-dash-density') {
      const lines = findingLines(m, sources.get(m.path), { hits: false });
      for (const l of lines.slice(0, MAX_DASH_LINES_LISTED)) console.log(`  ${l}`);
      if (lines.length > MAX_DASH_LINES_LISTED) {
        console.log(`  … ${lines.length - MAX_DASH_LINES_LISTED} more (--report lists all)`);
      }
    } else if (v.kind === 'pattern') {
      for (const l of findingLines({ ...m, hits: v.hits }, sources.get(m.path), {
        dashes: false,
      })) {
        console.log(`  ${l}`);
      }
    }
  }

  const refViolations = checkReferences({ root, texts, refsBaselinePath, update });

  if (refViolations.length > 0) {
    for (const v of refViolations) console.log(describeViolation(v));
    console.error(
      `check-statebloom-prose: ${refViolations.length} reference(s) to a file or \`just\` recipe that does not exist. Fix the doc or the name; a known miss is listed in ${REFS_BASELINE_REL}, which is never added to.`
    );
  }
  if (violations.length > 0) {
    console.error(
      `check-statebloom-prose: ${violations.length} violation(s). Reword the lines listed; a ceiling is lowered with --update-baseline and never raised.`
    );
  }
  if (violations.length > 0 || refViolations.length > 0) return 1;
  console.error(`check-statebloom-prose: ${measurements.length} file(s) within their ceilings`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
