#!/usr/bin/env node
// The published text claims no more about accessibility than the conformance records support.
//
// It reads what an adopter reads: the README files, the pages of the docs site with their titles and
// descriptions, the guides, llms.txt, the agent guide and skills, the scaffold's own pages, the
// one-sentence definition of StateBloom, the descriptions and keywords of the packages, the titles and
// summaries of the gallery sections, the accessibility conformance report, and the doc comments that
// become API pages. ADRs, DESIGN.md files and CONTRIBUTING.md are for contributors and are left out.
//
// scripts/conformance/claims.mjs lists the claims, the wording that may make them and what each needs.
//
// Remedy: say less, or, when the sentence claims nothing about StateBloom, add it with the reason to
// scripts/conformance/reviewed-wording.json (`--candidates true` prints each sentence as an entry).
//
// Usage: node scripts/statebloom-guards/accessibility-claims.mjs [--root <dir>] [--candidates true]
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadComponentSections } from '../../site/scripts/lib/component-pages.mjs';
import {
  CONFORMANCE_ROUTE,
  conformanceFeaturesPage,
  conformanceIndex,
  conformancePage,
} from '../../site/scripts/lib/conformance-pages.mjs';
import { claimsIn } from '../conformance/claims.mjs';
import { readEvidence } from '../conformance/evidence.mjs';
import { featureSection, readFeatureSources } from '../conformance/features.mjs';
import { readReport, REPORT_HTML } from '../conformance/report.mjs';
import { contrastCorpusOf, corpusOf, proseOf } from '../lib/statebloom-prose.mjs';
import { listFiles, parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

const REVIEWED = 'scripts/conformance/reviewed-wording.json';
const FOR_CONTRIBUTORS = /^(?:adrs\/|CONTRIBUTING\.md$|site\/README\.md$)|\/DESIGN\.md$/;
const NAV = 'site/src/nav.mjs';
/** Renders the conformance pages from the evidence, so what it renders is what is read. */
const CONFORMANCE_PAGES = 'site/scripts/lib/conformance-pages.mjs';

const BLOCK_TAGS =
  /<\/?(?:p|li|ul|ol|h[1-6]|t[dhr]|table|thead|tbody|section|div|dt|dd|dl|summary|details|[A-Z]\w*)\b/g;
const STRINGS = /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`/g;

const stringsOf = (code) =>
  [...code.replaceAll(/^\s*\/\/.*$/gm, '').matchAll(STRINGS)].map(
    ([, single, double, template]) => single ?? double ?? template
  );

/** The conformance pages without the notes of the entries, which are the evidence itself. */
function conformancePagesText(root, evidence) {
  const { sections } = loadComponentSections(root);
  const items = evidence.map((item) => ({
    ...item,
    entries: item.entries.map((entry) => ({ ...entry, notes: '' })),
  }));
  const pages = sections.map((section) =>
    conformancePage(
      section,
      items.find(({ id }) => id === section.id)
    )
  );
  const features = featureSection(items, readFeatureSources(root), {
    columns: 'full',
    results: `${CONFORMANCE_ROUTE}#components`,
  });
  const index = conformanceIndex(sections, items, readReport(root)?.version);
  return proseOf(
    'conformance.md',
    [index, conformanceFeaturesPage(features), ...pages].join('\n\n')
  );
}

/** The published prose of one file, a blank line between its blocks. */
function publishedText(root, file, evidence) {
  if (file === CONFORMANCE_PAGES) return conformancePagesText(root, evidence);
  const text = readFileSync(join(root, file), 'utf8');
  if (file.endsWith('/package.json')) {
    const { description = '', keywords = [] } = JSON.parse(text);
    return [description, ...keywords].join('\n\n');
  }
  if (file.endsWith('.mjs') || file.startsWith('examples/gallery/')) {
    return stringsOf(text).join('\n\n');
  }
  // The report without its style sheet and head, as a page has them.
  if (file === REPORT_HTML) return proseOf('report.astro', text.replaceAll(BLOCK_TAGS, '\n\n$&'));
  if (!file.endsWith('.astro')) return proseOf(file, text);
  // A page's title and description are attributes, which proseOf drops with the tag.
  const attributes = [...text.matchAll(/\s(?:title|description)="([^"]*)"/g)].map(
    ([, value]) => value
  );
  const blocks = text.replaceAll(BLOCK_TAGS, '\n\n$&');
  return [proseOf(file, blocks), ...attributes].join('\n\n');
}

/** The sentences of `text`; a heading, a list item and a table cell each end one. */
const sentencesOf = (text) =>
  text
    .split(/\n\s*\n|\n(?=\s*(?:[-*|#>]|\d+\.)\s)|\|/)
    .flatMap((block) =>
      block
        .replaceAll(/\s+/g, ' ')
        .trim()
        .split(/(?<=[.!?])\s+(?=[A-Z“"*])/)
    )
    .filter((sentence) => sentence !== '');

function publishedFiles(root) {
  const files = [...corpusOf(root).keys(), ...contrastCorpusOf(root).keys()].filter(
    (file) => !FOR_CONTRIBUTORS.test(file)
  );
  files.push(
    ...listFiles(root, ['packages'], (file) => /^packages\/[^/]+\/package\.json$/.test(file)),
    ...listFiles(root, ['examples/gallery/src/sections'], (file) => /(?<!\.test)\.ts$/.test(file)),
    ...[NAV, CONFORMANCE_PAGES, REPORT_HTML].filter((file) => existsSync(join(root, file)))
  );
  return [...new Set(files)].toSorted();
}

function readReviewed(root) {
  const path = join(root, REVIEWED);
  const reviewed = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
  for (const [index, entry] of reviewed.entries()) {
    for (const field of ['file', 'text', 'reason']) {
      if (typeof entry[field] !== 'string' || entry[field].trim() === '') {
        throw new UsageError(`${REVIEWED}: entry ${index} needs "${field}"`);
      }
    }
  }
  return reviewed;
}

await runGuard('accessibility-claims', () => {
  const options = parseOptions(process.argv.slice(2), ['candidates', 'root']);
  const root = rootFrom(options);
  const files = publishedFiles(root);
  if (files.length === 0) throw new UsageError(`no published text found under ${root}`);
  const evidence = readEvidence(root);
  const reviewed = readReviewed(root);
  const used = new Set();
  const candidates = [];
  const problems = [];
  let count = 0;
  for (const file of files) {
    for (const text of new Set(sentencesOf(publishedText(root, file, evidence)))) {
      const claims = claimsIn(text);
      if (claims.length === 0) continue;
      count += 1;
      const entry = reviewed.find((known) => known.file === file && known.text === text);
      if (entry !== undefined) {
        used.add(entry);
        continue;
      }
      const reasons = claims.flatMap(({ says, unsupported }) => {
        const missing = /** @type {(...of: any[]) => any[]} */ (unsupported)(
          evidence,
          undefined,
          text
        );
        return missing.length === 0 ? [] : [`may say that ${says}: ${missing[0]}`];
      });
      if (reasons.length === 0) continue;
      candidates.push({ file, text, reason: '' });
      problems.push(`${file}: "${text}"\n    ${reasons.join('\n    ')}`);
    }
  }
  if (options.candidates === 'true') {
    console.log(JSON.stringify(candidates, null, 2));
    return 0;
  }
  for (const entry of reviewed) {
    if (!used.has(entry)) {
      problems.push(`${REVIEWED}: "${entry.text}" is no longer in ${entry.file}; remove the entry`);
    }
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    console.error(
      `FAIL accessibility-claims: ${problems.length} problem(s). Say less, or list a sentence that claims nothing about StateBloom in ${REVIEWED}.`
    );
    return 1;
  }
  console.log(
    `OK accessibility-claims: ${count} sentence(s) in ${files.length} files, ${used.size} reviewed.`
  );
  return 0;
});
