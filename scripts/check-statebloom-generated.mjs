#!/usr/bin/env node
// scripts/check-statebloom-generated.mjs — regenerate StateBloom's generated artifacts and fail when a
// committed one was stale.
//
// Usage (from the repository root, same command in the monorepo and the exported repository):
//   node scripts/check-statebloom-generated.mjs           regenerate, then compare; exit 1 on drift
//   node scripts/check-statebloom-generated.mjs --write   regenerate only (the remedy for drift)
//
// Regeneration first writes `packages/ui/tokens.css` from `packages/ui/tokens.json` and stamps the
// token contrast table into `guides/design_system_tokens.md` (scripts/gen-ui-tokens.mjs), writes
// `packages/{view,ui}/custom-elements.json` and `web-types.json` from the element sources and stamps
// the styling-hooks table into `packages/ui/README.md` (scripts/gen-element-manifests.mjs), then runs
// `gen:api` and `gen:counts` in `site/`, installing `site/`'s dependencies with `npm ci` when they
// are missing (scripts/lib/statebloom-generated.mjs, `generateDocs`). It rewrites
// `packages/*/API.md`, `packages/view/help-exports.json`, `site/src/pages/api/**` (gitignored), and
// stamps the counts into the marked regions of `site/public/llms.txt`, both StateBloom skill copies
// and `packages/view/README.md` (committed). Last, it stamps the definition of StateBloom into
// `README.md`, `site/public/llms.txt` and `packages/view/README.md`, and the docs home page's code
// sample, SB201 exchange and size budget into `README.md`, after checking that the pages which render
// the definition still import it (scripts/gen-statebloom-intro.mjs). Then it stamps the "How do I…?"
// rows (site/scripts/lib/how-do-i.mjs) as the table of both skill copies, after checking that the page
// renders them (scripts/gen-statebloom-how-do-i.mjs). Last, it stamps the table of accessibility
// features into `README.md` (scripts/gen-accessibility-table.mjs). The check fails when a committed file changed or a
// generated file was not produced.
// Exit: 0 clean; 1 drift or a generator failure, each named with the command that fixes it.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACCESSIBILITY_ARTIFACTS, generateAccessibilityTable } from './gen-accessibility-table.mjs';
import { ELEMENT_MANIFEST_ARTIFACTS, generateElementManifests } from './gen-element-manifests.mjs';
import { generateHowDoI, HOW_DO_I_ARTIFACTS } from './gen-statebloom-how-do-i.mjs';
import { generateIntro, INTRO_ARTIFACTS } from './gen-statebloom-intro.mjs';
import { generateUiTokens, UI_TOKEN_ARTIFACTS } from './gen-ui-tokens.mjs';
import {
  checkGenerated,
  COMMITTED_ARTIFACTS,
  GENERATE_DOCS_COMMAND,
  generateDocs,
} from './lib/statebloom-generated.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const unknown = args.filter((arg) => arg !== '--write');
if (unknown.length > 0) {
  console.error(`check-statebloom-generated: unknown argument(s): ${unknown.join(' ')}`);
  console.error('usage: node scripts/check-statebloom-generated.mjs [--write]');
  process.exit(2);
}

const generate = async () => {
  generateUiTokens({ root });
  generateElementManifests({ root });
  generateDocs({ root });
  generateIntro({ root });
  generateHowDoI({ root });
  generateAccessibilityTable({ root });
};

try {
  if (args.includes('--write')) {
    await generate();
    console.log('check-statebloom-generated: regenerated; review `git diff` and commit the result');
  } else {
    const stale = await checkGenerated({
      root,
      generate,
      committed: [
        ...new Set([
          ...COMMITTED_ARTIFACTS,
          ...UI_TOKEN_ARTIFACTS,
          ...ELEMENT_MANIFEST_ARTIFACTS,
          ...INTRO_ARTIFACTS,
          ...HOW_DO_I_ARTIFACTS,
          ...ACCESSIBILITY_ARTIFACTS,
        ]),
      ],
    });
    if (stale.length > 0) {
      console.error(
        `check-statebloom-generated: ${stale.length} generated artifact(s) out of date:`
      );
      for (const { path, reason } of stale) console.error(`  ${path} ${reason}`);
      console.error(`Regenerate with \`${GENERATE_DOCS_COMMAND}\` and commit the committed files.`);
      process.exit(1);
    }
    console.log('check-statebloom-generated: ok (every generated artifact matches its source)');
  }
} catch (error) {
  console.error(`check-statebloom-generated: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
