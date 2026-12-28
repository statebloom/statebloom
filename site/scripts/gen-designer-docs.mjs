#!/usr/bin/env node
// gen-designer-docs.mjs
//
// Renders the site's two designer-facing docs pages framed by src/pages/theming.astro and
// src/pages/overrides.astro: src/pages/tokens.md (the full token grammar) and
// src/pages/override-contract.md (the override contract + the data-* state contract). This is a
// build-time step, following gen-api-reference.mjs (see site/README.md, "How the API reference is generated"): copy the real
// contributor doc verbatim, rewrite only its relative links so they do not 404 on the site, inject
// frontmatter, and never re-transcribe or paraphrase the prose by hand. The output is generated
// (gitignored), never committed, so there is no separate artifact that can drift from
// guides/design_system_tokens.md or guides/design_system_authoring.md; re-running this script on
// every build is the drift guard.
//
// Both leave out the blocks a guide marks `<!-- site:omit -->`: what is for maintainers, such as how
// this repository checks a rule. The guide keeps it under a note that says who it is for
// (lib/omit-blocks.mjs). scripts/statebloom-guards/docs-site-build-output.mjs fails when a built page
// names a decision record by number, a test or a path of this repository.
//
//   1. tokens.md: design_system_tokens.md.
//   2. override-contract.md: design_system_authoring.md's "One call-form" (§3, which contains "The
//      override contract") and "One state idiom" (§4) sections, cut at markdown `## ` headings. The
//      decision record of the `data-*` contract is linked from §4 and not copied.
//
// Not copied here: the shadcn→StateBloom axis-mapping table. That table is short, hand-composed
// factual content (not multi-paragraph prose at risk of drift the way the three docs above are),
// and this repository builds no page that holds it.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { omitSiteBlocks } from './lib/omit-blocks.mjs';
import { sourceLink } from './lib/public-repo.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(SITE_ROOT, '..');
const PAGES_DIR = path.join(SITE_ROOT, 'src', 'pages');

const TOKENS_SRC = 'guides/design_system_tokens.md';
const AUTHORING_SRC = 'guides/design_system_authoring.md';

function fail(message) {
  console.error(`\nFAIL ${message}\n`);
  process.exit(1);
}

function readRepoFile(repoRelativePath) {
  const abs = path.join(REPO_ROOT, repoRelativePath);
  if (!existsSync(abs)) fail(`Source doc not found: ${abs}`);
  return readFileSync(abs, 'utf8');
}

/**
 * Rewrite a doc's relative markdown links so nothing 404s once copied onto the site. Mirrors
 * gen-api-reference.mjs's `rewriteRelativeLinks`, with two extra in-site special cases: a link to
 * design_system_tokens.md is redirected to this site's own generated `/tokens/` page, and a link to
 * design_system_authoring.md is redirected to `/override-contract/`. Both keep the reader on-site
 * instead of sending them to GitHub for a doc this site already renders.
 */
function rewriteRelativeLinks(markdown, baseDir) {
  return markdown.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, text, url) => {
    if (/^https?:\/\//.test(url) || url.startsWith('#') || url.startsWith('/')) return whole;
    const [pathPart, hash] = url.split('#');
    const hashSuffix = hash ? `#${hash}` : '';
    const resolved = path.posix.normalize(path.posix.join(baseDir, pathPart)).replace(/\/$/, '');

    if (resolved === TOKENS_SRC) return `[${text}](/tokens/${hashSuffix})`;
    if (resolved === AUTHORING_SRC) return `[${text}](/override-contract/${hashSuffix})`;

    return sourceLink(text, resolved, { suffix: hashSuffix });
  });
}

/** Byte-identical slice of `markdown` from the line matching `startRe` up to (not including) the
 * next line matching `stopRe` (or end of doc if `stopRe` never matches again). Used to pull "One
 * call-form" (§3) + "One state idiom" (§4) out of design_system_authoring.md without paraphrasing:
 * this is a boundary cut, not a rewrite, so the extracted text is still the doc's own words. */
function sliceBetweenHeadings(markdown, startRe, stopRe) {
  const lines = markdown.split('\n');
  const startIdx = lines.findIndex((l) => startRe.test(l));
  if (startIdx === -1) fail(`sliceBetweenHeadings: start heading not found (${startRe})`);
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (stopRe.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx, endIdx).join('\n').trimEnd();
}

// `source` is the repo-relative file the page is built from; the page's "Edit this page" link goes
// there (src/layouts/MarkdownDocsLayout.astro).
function frontmatter(title, description, source) {
  const safeTitle = title.replace(/'/g, "''");
  const safeDescription = description.replace(/'/g, "''");
  return ['---', 'layout: ../layouts/MarkdownDocsLayout.astro', `title: '${safeTitle}'`, `description: '${safeDescription}'`, `source: '${source}'`, '---'].join('\n');
}

// ── tokens.md ────────────────────────────────────────────────────────────────

function generateTokensPage() {
  const raw = readRepoFile(TOKENS_SRC);
  const rewritten = rewriteRelativeLinks(omitSiteBlocks(raw, TOKENS_SRC), 'guides');
  // The guide's own heading names it for contributors.
  const title = 'Token reference';

  const content = [
    frontmatter(title, 'The tokens of @statebloom/ui: colors, type, spacing, sizes, radius, motion, layers and forced colors, with their names and values.', TOKENS_SRC),
    '',
    rewritten.replace(/^# .*$/m, `# ${title}`).trimEnd(),
    '',
  ].join('\n');

  mkdirSync(PAGES_DIR, { recursive: true });
  const outPath = path.join(PAGES_DIR, 'tokens.md');
  writeFileSync(outPath, content, 'utf8');
  return { outPath, title };
}

// ── override-contract.md ────────────────────────────────────────────────────

function generateOverrideContractPage() {
  const authoringRaw = readRepoFile(AUTHORING_SRC);
  const authoringSlice = sliceBetweenHeadings(authoringRaw, /^## 3\./, /^## 5\./);
  const authoringRewritten = rewriteRelativeLinks(
    omitSiteBlocks(authoringSlice, AUTHORING_SRC),
    'guides'
  );

  const title = 'Override contract';
  const description =
    'How to change one component: the class option, merged last with tailwind-merge, and the data-* and :state() hooks that show its state.';

  const content = [
    frontmatter(title, description, AUTHORING_SRC),
    '',
    `# ${title}`,
    '',
    'Every StateBloom component can be changed where you use it, before you copy it and without',
    '`!important`. There are two ways: the `class` option, and styling by the state a component shows.',
    '',
    authoringRewritten.trimEnd(),
    '',
  ].join('\n');

  mkdirSync(PAGES_DIR, { recursive: true });
  const outPath = path.join(PAGES_DIR, 'override-contract.md');
  writeFileSync(outPath, content, 'utf8');
  return { outPath, title };
}

// ── Main ──────────────────────────────────────────────────────────────────

const tokens = generateTokensPage();
console.log(`OK Generated ${path.relative(SITE_ROOT, tokens.outPath)}  ("${tokens.title}")`);

const overrides = generateOverrideContractPage();
console.log(`OK Generated ${path.relative(SITE_ROOT, overrides.outPath)}  ("${overrides.title}")`);
