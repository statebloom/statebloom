#!/usr/bin/env node
// gen-conformance-pages.mjs
//
// Writes src/pages/conformance/ (gitignored; `npm run gen:conformance`, which `pnpm build:site` runs
// before `astro build`): the index and one page per gallery section, from the conformance records in
// packages/ui/conformance/. scripts/lib/conformance-pages.mjs has the text. It fails, naming the
// section, when a section has no record: such a page would say nothing. Problems a record has beyond
// that are `pnpm run check:conformance`'s to report; the pages show what is there.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readEvidence } from '../../scripts/conformance/evidence.mjs';
import { featureSection, readFeatureSources } from '../../scripts/conformance/features.mjs';
import { readReport, REPORT_HTML } from '../../scripts/conformance/report.mjs';
import { loadComponentSections } from './lib/component-pages.mjs';
import {
  CONFORMANCE_ROUTE,
  conformanceFeaturesPage,
  conformanceIndex,
  conformancePage,
  conformanceReportPage,
} from './lib/conformance-pages.mjs';

const SITE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(SITE_ROOT, '..');
const OUT_DIR = path.join(SITE_ROOT, 'src', 'pages', 'conformance');

const { sections } = loadComponentSections(REPO_ROOT);
const evidence = readEvidence(REPO_ROOT);
const without = evidence.filter(({ entries }) => entries.length === 0);
if (without.length > 0) {
  for (const { id, problems } of without) {
    console.error(`FAIL gen:conformance: packages/ui/conformance/${id}.json ${problems[0]}`);
  }
  process.exit(1);
}

// This directory is this script's output alone: clear it so a page for a removed section never ships.
rmSync(OUT_DIR, { force: true, recursive: true });
mkdirSync(OUT_DIR, { recursive: true });
const features = featureSection(evidence, readFeatureSources(REPO_ROOT), {
  columns: 'full',
  results: `${CONFORMANCE_ROUTE}#components`,
});
const report = readReport(REPO_ROOT);
writeFileSync(path.join(OUT_DIR, 'index.md'), conformanceIndex(sections, evidence, report?.version));
if (report !== null) {
  const html = readFileSync(path.join(REPO_ROOT, REPORT_HTML), 'utf8');
  writeFileSync(path.join(OUT_DIR, 'report.md'), conformanceReportPage(html, report.version));
}
writeFileSync(path.join(OUT_DIR, 'features.md'), conformanceFeaturesPage(features));
for (const section of sections) {
  const page = conformancePage(section, evidence.find(({ id }) => id === section.id));
  writeFileSync(path.join(OUT_DIR, `${section.id}.md`), page);
}
console.log(
  `OK Generated the conformance index, the features and ${sections.length} pages (src/pages/conformance/).`
);
