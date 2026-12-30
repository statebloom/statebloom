#!/usr/bin/env node
// scripts/gen-statebloom-how-do-i.mjs: keep the "What the framework handles for you" table of both
// StateBloom skill copies identical to the rows the "How do I…?" page renders
// (site/scripts/lib/how-do-i.mjs says where they live).
//
// It also stamps the `host-examples` region of both copies, one example per host framework, from the
// samples site/scripts/lib/host-examples.mjs names.
//
// It stamps the `<!-- generated:how-do-i -->…<!-- /generated:how-do-i -->` region of
// packages/view/skills/statebloom/SKILL.md and of the scaffold template's copy under
// packages/create-statebloom/template/.agents/skills/statebloom/. The page itself
// (site/src/pages/how-do-i.astro) renders `HOW_DO_I` from the module, so it cannot hold other rows;
// this script fails when it no longer imports and uses them.
//
// `node scripts/check-statebloom-generated.mjs` runs this and fails when a skill copy changed;
// `--write` (or running this script) restamps them.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostExamples } from '../site/scripts/lib/host-examples.mjs';
import { howDoITable } from '../site/scripts/lib/how-do-i.mjs';
import { parseCliArgsOrExit } from './lib/cli-args.mjs';
import { isEntryPoint } from './lib/entry-point.mjs';
import { stampRegions } from './lib/statebloom-generated.mjs';

/** Tracked files this generator stamps, relative to the repository root. */
export const HOW_DO_I_ARTIFACTS = [
  'packages/view/skills/statebloom/SKILL.md',
  'packages/create-statebloom/template/.agents/skills/statebloom/SKILL.md',
];

/** Pages that render the rows by importing site/scripts/lib/how-do-i.mjs. */
export const HOW_DO_I_PAGES = ['site/src/pages/how-do-i.astro'];

const IMPORTS_ROWS =
  /import\s*\{[^}]*\bHOW_DO_I\b[^}]*\}\s*from\s*'(?:\.\.\/)+scripts\/lib\/how-do-i\.mjs';/;

// The region holds a table, a block of its own: the markers sit on their own lines, separated from
// the table by blank lines, so Prettier and Markdown readers see an ordinary table.
const block = (markdown) => `\n\n${markdown}\n\n`;

/** Fails when a page in `HOW_DO_I_PAGES` does not import `HOW_DO_I` and use it after the import. */
export function checkHowDoIPages({ root }) {
  const missing = HOW_DO_I_PAGES.filter((rel) => {
    const text = readFileSync(join(root, rel), 'utf8');
    const match = IMPORTS_ROWS.exec(text);
    return match === null || !text.slice(match.index + match[0].length).includes('HOW_DO_I');
  });
  if (missing.length > 0) {
    throw new Error(
      `${missing.join(', ')} must render \`HOW_DO_I\` imported from site/scripts/lib/how-do-i.mjs, ` +
        'not rows of its own.'
    );
  }
}

/** Stamp every `HOW_DO_I_ARTIFACTS` file under `root`, after checking `HOW_DO_I_PAGES`. */
export function generateHowDoI({ root }) {
  checkHowDoIPages({ root });
  const regions = { 'how-do-i': block(howDoITable()), 'host-examples': block(hostExamples(root)) };
  for (const rel of HOW_DO_I_ARTIFACTS) {
    const file = join(root, rel);
    const before = readFileSync(file, 'utf8');
    const after = stampRegions(before, regions, rel);
    if (after !== before) writeFileSync(file, after, 'utf8');
  }
}

if (isEntryPoint(import.meta.url)) {
  parseCliArgsOrExit({}, { usage: 'Usage: node scripts/gen-statebloom-how-do-i.mjs' });
  generateHowDoI({ root: join(dirname(fileURLToPath(import.meta.url)), '..') });
  console.error(`[gen-statebloom-how-do-i] stamped ${HOW_DO_I_ARTIFACTS.join(', ')}`);
}
