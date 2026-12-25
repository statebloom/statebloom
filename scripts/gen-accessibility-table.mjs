#!/usr/bin/env node
// scripts/gen-accessibility-table.mjs: stamp the table of accessibility features into the
// `accessibility-features` region of README.md, from the conformance records and the checks
// (scripts/conformance/features.mjs). The docs site renders the same table on /conformance/
// (site/scripts/gen-conformance-pages.mjs).
//
// `node scripts/check-statebloom-generated.mjs` runs this and fails when README.md changed;
// `--write` (or running this script) restamps it.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFORMANCE_ROUTE } from '../site/scripts/lib/conformance-pages.mjs';
import { SITE_URL } from '../site/scripts/lib/site-url.mjs';
import { readEvidence } from './conformance/evidence.mjs';
import { featureSection, readFeatureSources } from './conformance/features.mjs';
import { parseCliArgsOrExit } from './lib/cli-args.mjs';
import { isEntryPoint } from './lib/entry-point.mjs';
import { stampRegions } from './lib/statebloom-generated.mjs';

/** Tracked files this generator stamps, relative to the repository root. */
export const ACCESSIBILITY_ARTIFACTS = ['README.md'];

export function generateAccessibilityTable({ root }) {
  const section = featureSection(readEvidence(root), readFeatureSources(root), {
    columns: 'short',
    results: `${SITE_URL}${CONFORMANCE_ROUTE}`,
  });
  for (const rel of ACCESSIBILITY_ARTIFACTS) {
    const before = readFileSync(join(root, rel), 'utf8');
    const after = stampRegions(before, { 'accessibility-features': `\n\n${section}\n\n` }, rel);
    if (after !== before) writeFileSync(join(root, rel), after, 'utf8');
  }
}

if (isEntryPoint(import.meta.url)) {
  parseCliArgsOrExit({}, { usage: 'Usage: node scripts/gen-accessibility-table.mjs' });
  generateAccessibilityTable({ root: join(dirname(fileURLToPath(import.meta.url)), '..') });
  console.error(`[gen-accessibility-table] stamped ${ACCESSIBILITY_ARTIFACTS.join(', ')}`);
}
