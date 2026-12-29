#!/usr/bin/env node
// scripts/statebloom-guards/design-tokens.mjs — design-token rules for the published StateBloom
// layer (packages/ui/src, packages/view/src). Rationale: guides/design_system_tokens.md, "Enforcement
// policy", and guides/design_system_authoring.md §2.
//
// Usage: node scripts/statebloom-guards/design-tokens.mjs [--root <dir>]   (pnpm run check:design-tokens)
// Exit: 0 clean; 1 a violation; 2 the guard could not run (no source files found, no
// packages/ui/tokens.css to check against, or Tailwind could not be loaded).
//
// Eight rules on the two source trees, applied to real code only: comments are blanked first, so prose that names a banned
// utility is not a finding.
//   design-token-palette-color      raw Tailwind palette colours (bg-red-50, bg-black/40); use a
//                                   semantic token utility (the modal scrim is bg-overlay).
//   design-token-class-const        BTN_*/CARD_*/BADGE_* class-string constants; use the shared primitives.
//                                   <NAME>_DEFAULT_TAG is an element's tag, not a class string.
//   design-token-inline-svg         inline <svg> markup; use the icon registry (icon('Name')). The registry
//                                   (packages/view/src/icon.ts), the data-driven sparkline
//                                   (packages/ui/src/sparkline.ts), the glyphs `<sb-callout>` draws
//                                   without a host's catalog (packages/ui/src/callout-icons.ts) and test
//                                   files are exempt by role.
//   design-token-z-index            z-<n> / z-[<n>] outside the named layer scale (z-base … z-dev).
//   design-token-theme-key          a named z-<name> / shadow-<name> utility that compiles to nothing:
//                                   no --z-index-<name> / --shadow-<name> (or shadow colour) theme key
//                                   in packages/ui/tokens.css or Tailwind's default theme. Checked by
//                                   compiling every such class with Tailwind; test files are exempt,
//                                   as they are from styles.css.
//   design-token-focus-ring-width   a numeric ring-/outline- width under a focus variant
//                                   (focus-visible:ring-2); use ring-focus / outline-focus, which read
//                                   --sb-focus-ring-width. Test files are exempt (a consumer's width).
//   design-token-class-prefix       a utility class without the `sb:` of a component's own classes
//                                   (`px-4` for `sb:px-4`). styles.css has no rule for it, and in an
//                                   application's Tailwind build it is not overridden by `class`
//                                   (ADR-0046 §7). Checked by compiling every word with a `-`, `:` or
//                                   `[` in it; test files are exempt.
//   design-token-logical-properties ml-/mr-/pl-/pr- in the packages/ui primitives; use ms-/me-/ps-/pe-.
//
// Two more rules cover every file that can paint: the packages, the site, the examples and the
// guides. A custom property that is not there paints nothing and raises no error, so nothing else
// finds it.
//   design-token-old-name           a token by the name it had before the prefix (`surface` for
//                                   `sb-surface`);
//   design-token-undefined          var(--sb-*), Tailwind's (--sb-*) or getPropertyValue('--sb-*') of
//                                   a property no scanned file declares.
// The last rule covers the shipped source of every package, devtools included:
//   design-token-page-name          a read of a property without the prefix that neither
//                                   tokens.css, Tailwind's default theme nor a package's own source
//                                   declares. A page may use that name, and would restyle the
//                                   component by accident.
//
// The whole tree is scanned on every run. The published layer carries none of these patterns, so no
// file is grandfathered: a file that has one is a finding, whenever it was introduced.

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { blankComments } from '../lib/blank-js-comments.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import {
  isTestFile,
  lineOf,
  listFiles,
  parseOptions,
  REPO_ROOT,
  rootFrom,
  runGuard,
} from './lib.mjs';

const UI_SRC = 'packages/ui/src';
const VIEW_SRC = 'packages/view/src';
const UI_TOKENS_CSS = 'packages/ui/tokens.css';
const PACKAGE_SRC = /^packages\/[^/]+\/src\/.*\.tsx?$/;
const SVG_EXEMPT = new Set([
  `${VIEW_SRC}/icon.ts`,
  `${UI_SRC}/sparkline.ts`,
  `${UI_SRC}/callout-icons.ts`,
]);
const LAYER_TIERS = 'z-base/z-raised/z-sticky/z-overlay/z-toast/z-dev';

export const RULES = [
  {
    id: 'design-token-palette-color',
    regex:
      /\b(?:bg|text|border(?:-(?:[trblxyse]|bs|be))?|ring(?:-offset)?|outline|decoration|divide|fill|stroke|from|via|to|shadow|accent|caret)-(?:(?:red|blue|green|yellow|purple|pink|indigo|gray|slate|zinc|neutral|stone|orange|amber|lime|emerald|teal|cyan|sky|violet|fuchsia|rose)-[0-9]+|black|white)\b/g,
    applies: () => true,
    detail:
      'raw Tailwind palette-color utility; use a semantic token utility (bg-success-soft, text-destructive-soft-text, bg-overlay, ...) or the bg-[color:var(--token)] form',
  },
  {
    id: 'design-token-class-const',
    regex:
      /(?:^|[^A-Za-z0-9_])(?:export\s+)?const\s+(?:BTN|CARD|BADGE)_(?!DEFAULT_TAG\b)[A-Za-z0-9_]+\s*=/gm,
    applies: () => true,
    detail:
      'BTN_*/CARD_*/BADGE_* class constant; an ad-hoc primitive substitute, use the shared primitives',
  },
  {
    id: 'design-token-inline-svg',
    regex: /<svg(?:[\s>/]|$)/gm,
    applies: (rel) => !SVG_EXEMPT.has(rel) && !isTestFile(rel),
    detail:
      "inline <svg> markup; use the icon registry via icon('Name') instead of hand-rolled SVG",
  },
  {
    id: 'design-token-z-index',
    regex: /\bz-(?:\[[0-9]+\]|[0-9]+)/g,
    applies: () => true,
    detail: `raw z-index utility outside the layer scale; use ${LAYER_TIERS}`,
  },
  {
    id: 'design-token-focus-ring-width',
    regex: /(?<![^\s'"`])[^\s'"`]*focus[^\s'"`]*:(?:ring|outline)-[0-9]+(?![\w.-])/g,
    // A test may pass a consumer's own width, which the override contract lets win.
    applies: (rel) => !isTestFile(rel),
    detail:
      'focus indicator with a literal width; use ring-focus / outline-focus, which read --sb-focus-ring-width',
  },
  {
    id: 'design-token-logical-properties',
    regex: /\b(?:ml|mr|pl|pr)-(?:\[[^\]]+\]|[0-9]+(?:\.[0-9]+)?|px|auto)/g,
    applies: (rel) => rel.startsWith(`${UI_SRC}/`),
    detail:
      'physical margin/padding utility in a ui primitive; use the logical equivalent (ms-*/me-*/ps-*/pe-*)',
  },
];

const THEME_KEY_RULE = {
  id: 'design-token-theme-key',
  detail: `utility with no theme key, so Tailwind generates nothing for it; use a tier defined in packages/ui/tokens.json (${LAYER_TIERS}, shadow-raised/shadow-sticky/shadow-overlay/shadow-toast) or add the key there`,
};

const CLASS_PREFIX_RULE = {
  id: 'design-token-class-prefix',
  detail:
    'utility class without the prefix of a component’s own classes; write it with `sb:` in front',
};
/** The variant that `variants.css` declares for the classes of the components. */
const SB_VARIANT = '@custom-variant sb (:where(&));';
/** Modules whose text is CSS, where a word such as `inline-block` is a value. */
const CLASS_PREFIX_EXEMPT = new Set([`${UI_SRC}/pre-upgrade.ts`, `${VIEW_SRC}/pre-upgrade.ts`]);
/** A word that may be a utility class. A bare word such as `flex` is also a CSS value, so it is not read. */
const CLASS_WORD = /(?<=^|[\s'"`])(?!sb[:-])[a-z@[*-][^\s'"`]*[-:[][^\s'"`]*(?=$|[\s'"`])/gm;

/**
 * A class that is a named layer or elevation utility: `z-<name>` or `shadow-<name>`, with an
 * optional `/<n>` opacity for a shadow colour, optional variants (`focus:shadow-md`) and an
 * optional `!`. Numeric (`z-10`) and arbitrary (`z-[5]`) forms start with no letter and are the
 * z-index rule's business. The class must stand alone between whitespace or quotes, so
 * `drop-shadow-md`, `inset-shadow-sm` and a `z-index: 1` declaration in a CSS string do not match. Nor does
 * the property name alone, as `styleProperties` takes it.
 */
const NAMED_LAYER_UTILITY =
  /(?<=^|[\s'"`])(?:[^\s'"`]*:)?!?(?!z-index\b)(?:z|shadow)-[A-Za-z][\w-]*(?:\/\d+)?!?(?=$|[\s'"`])/gm;

/**
 * The named `z-*` / `shadow-*` classes in comment-blanked `code`, as `{ utility, line }`.
 * Shared with packages/ui/styles.node.test.ts, which checks each against the compiled styles.css.
 */
export function namedLayerUtilities(code) {
  return [...code.matchAll(NAMED_LAYER_UTILITY)].map((m) => ({
    utility: m[0],
    line: lineOf(code, m.index),
  }));
}

/**
 * Whether compiled `css` has a rule for class `cls`: Tailwind's selector for it (every character
 * outside [A-Za-z0-9_-] escaped), followed by anything but more of a class name (a variant's
 * `:focus`, a space, `{`).
 */
export function hasRule(css, cls) {
  const selector = `.${cls.replaceAll(/[^A-Za-z0-9_-]/g, (ch) => `\\${ch}`)}`;
  for (let at = css.indexOf(selector); at !== -1; at = css.indexOf(selector, at + 1)) {
    if (!/[\w\\-]/.test(css[at + selector.length] ?? '')) return true;
  }
  return false;
}

/** A `require` that finds the Tailwind of @tailwindcss/cli. */
function requireTailwind() {
  const uiPackage = join(REPO_ROOT, 'packages/ui/package.json');
  return createRequire(createRequire(uiPackage).resolve('@tailwindcss/cli/package.json'));
}

/** The CSS text of Tailwind's default theme. */
export const tailwindTheme = () =>
  readFileSync(requireTailwind().resolve('tailwindcss/theme.css'), 'utf8');

/**
 * Tailwind's CSS for `candidates`, compiled from its default theme followed by `stylesheets` (CSS
 * text, such as tokens.css and variants.css) and the utilities layer. Tailwind is the copy
 * @tailwindcss/cli in packages/ui uses to build styles.css, so the result is what the shipped
 * stylesheet and an adopter's build get.
 */
export async function compileTailwind(candidates, stylesheets) {
  const { compile } = requireTailwind()('tailwindcss');
  const source = [tailwindTheme(), ...stylesheets, '@tailwind utilities;'].join('\n');
  const compiler = await compile(source, { base: REPO_ROOT });
  return compiler.build([...candidates]);
}

/**
 * The subset of `utilities` that compile to no rule against the `tokens.css` at `tokensPath` and the
 * `variants.css` beside it.
 */
export async function uncompiledUtilities(utilities, tokensPath) {
  const variants = join(dirname(tokensPath), 'variants.css');
  const css = await compileTailwind(utilities, [
    readFileSync(tokensPath, 'utf8'),
    existsSync(variants) ? readFileSync(variants, 'utf8') : SB_VARIANT,
  ]);
  return new Set([...utilities].filter((cls) => !hasRule(css, cls)));
}

const PAINT_ROOTS = ['packages', 'site/src', 'site/usage', 'site/public', 'examples', 'guides'];
const PAINT_FILE = /\.(?:[cm]?[jt]sx?|css|html|astro|mdx?|json|svelte|vue|txt)$/;
/**
 * Build output and pages generated from the sources above (.gitignore), which may be stale, and
 * changelogs, which keep old names.
 */
const PAINT_SKIP =
  /(?:^|\/)(?:\.[^/]+|dist[^/]*)\/|(?:^|\/)(?:CHANGELOG|API)\.md$|^site\/public\/gallery\/|^site\/src\/pages\/(?:(?:api|components|conformance)\/|(?:tokens|tutorial|override-contract)\.md$)/;

const DECLARATION = /(?:(--sb-[\w-]+)\s*:|setProperty\(\s*['"`](--sb-[\w-]+))/g;
/** A read of a whole name: `var(--sb-${name})` and a `--sb-radius-*` in prose are not one. */
const READ =
  /(?:var\(\s*|-\((?:[a-z-]+:)?|getPropertyValue\(\s*['"`])(--sb-[\w-]*\w)(?=[\s),'"`])/g;

/**
 * Findings of the two rules over `files` (`[{ rel, source }]`). `tokensCss` gives the old names: a
 * token's name without `sb-`, except a radius, whose unprefixed name is Tailwind's own key.
 */
export function findPaintViolations(files, tokensCss) {
  const old = new Set();
  for (const [, name] of tokensCss.matchAll(/^\s*--sb-([\w-]+):/gm)) {
    if (!name.startsWith('radius-')) old.add(name);
  }
  const oldName = new RegExp(`(?<![\\w-])--(?:${[...old].join('|')})(?![\\w-])`, 'g');
  const declared = new Set();
  for (const { source } of [...files, { source: tokensCss }]) {
    for (const m of source.matchAll(DECLARATION)) declared.add(m[1] ?? m[2]);
  }
  const hits = [];
  for (const { rel, source } of files) {
    for (const m of old.size === 0 ? [] : source.matchAll(oldName)) {
      hits.push({
        id: 'design-token-old-name',
        rel,
        line: lineOf(source, m.index),
        match: m[0],
        detail: `old token name, which nothing defines; write --sb-${m[0].slice(2)}`,
      });
    }
    for (const m of source.matchAll(READ)) {
      if (declared.has(m[1])) continue;
      hits.push({
        id: 'design-token-undefined',
        rel,
        line: lineOf(source, m.index),
        match: m[1],
        detail: 'custom property that no file declares, so it paints nothing',
      });
    }
  }
  return hits;
}

const ANY_DECLARATION = /(--[\w-]+)\s*:|setProperty\(\s*['"`](--[\w-]+)/g;
/** As `READ`, for the names without the prefix. Tailwind sets its own `--tw-*` where it reads them. */
const PAGE_NAME_READ =
  /(?:var\(\s*|-\((?:[a-z-]+:)?|getPropertyValue\(\s*['"`])(--(?!sb-|tw-)[\w-]*\w)(?=[\s),'"`])/g;

/**
 * Findings of `design-token-page-name` over the shipped sources in `files`. `themeCss` is the CSS
 * whose properties a package may read: tokens.css and Tailwind's default theme.
 */
export function findPageNames(files, themeCss) {
  const sources = files
    .filter(({ rel }) => PACKAGE_SRC.test(rel) && !isTestFile(rel))
    .map(({ rel, source }) => ({ rel, code: blankComments(source) }));
  const declared = new Set();
  for (const { code } of [...sources, { code: themeCss }]) {
    for (const m of code.matchAll(ANY_DECLARATION)) declared.add(m[1] ?? m[2]);
  }
  return sources.flatMap(({ rel, code }) =>
    [...code.matchAll(PAGE_NAME_READ)]
      .filter((m) => !declared.has(m[1]))
      .map((m) => ({
        id: 'design-token-page-name',
        rel,
        line: lineOf(code, m.index),
        match: m[1],
        detail:
          'property that is no token, so a page that uses the name restyles this; read a --sb-* token',
      }))
  );
}

/** Findings for one file's source text: `{ id, line, match }`, in rule order. */
export function findViolations(rel, source) {
  return findInCode(rel, blankComments(source));
}

function findInCode(rel, code) {
  const hits = [];
  for (const rule of RULES) {
    if (!rule.applies(rel)) continue;
    for (const m of code.matchAll(rule.regex)) {
      hits.push({
        id: rule.id,
        line: lineOf(code, m.index),
        match: m[0].trim(),
        detail: rule.detail,
      });
    }
  }
  return hits;
}

async function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const files = listFiles(root, [UI_SRC, VIEW_SRC], (rel) => /\.tsx?$/.test(rel));
  if (files.length === 0) {
    console.error(
      `design-tokens: no .ts/.tsx files under ${UI_SRC} or ${VIEW_SRC}; refusing to report green.`
    );
    return 2;
  }
  const tokensPath = join(root, UI_TOKENS_CSS);
  if (!existsSync(tokensPath)) {
    console.error(`design-tokens: no ${UI_TOKENS_CSS} to check the token names against.`);
    return 2;
  }
  let count = 0;
  const named = [];
  const words = [];
  for (const rel of files) {
    const code = blankComments(readFileSync(join(root, rel), 'utf8'));
    for (const hit of findInCode(rel, code)) {
      console.log(`FAIL [${hit.id}] ${rel}:${hit.line}: ${hit.detail}: ${hit.match}`);
      count += 1;
    }
    if (!isTestFile(rel)) {
      for (const use of namedLayerUtilities(code)) named.push({ rel, ...use });
      if (CLASS_PREFIX_EXEMPT.has(rel)) continue;
      for (const m of code.matchAll(CLASS_WORD)) {
        words.push({ line: lineOf(code, m.index), rel, word: m[0] });
      }
    }
  }
  if (words.length > 0) {
    const missing = await uncompiledUtilities(new Set(words.map(({ word }) => word)), tokensPath);
    for (const { rel, line, word } of words) {
      if (missing.has(word)) continue;
      console.log(
        `FAIL [${CLASS_PREFIX_RULE.id}] ${rel}:${line}: ${CLASS_PREFIX_RULE.detail}: ${word}`
      );
      count += 1;
    }
  }
  if (named.length > 0) {
    const missing = await uncompiledUtilities(new Set(named.map((use) => use.utility)), tokensPath);
    for (const { rel, line, utility } of named) {
      if (!missing.has(utility)) continue;
      console.log(
        `FAIL [${THEME_KEY_RULE.id}] ${rel}:${line}: ${THEME_KEY_RULE.detail}: ${utility}`
      );
      count += 1;
    }
  }
  const painting = listFiles(
    root,
    PAINT_ROOTS,
    (rel) => PAINT_FILE.test(rel) && !PAINT_SKIP.test(rel)
  ).map((rel) => ({ rel, source: readFileSync(join(root, rel), 'utf8') }));
  const tokensCss = readFileSync(tokensPath, 'utf8');
  for (const hit of [
    ...findPaintViolations(painting, tokensCss),
    ...findPageNames(painting, `${tailwindTheme()}\n${tokensCss}`),
  ]) {
    console.log(`FAIL [${hit.id}] ${hit.rel}:${hit.line}: ${hit.detail}: ${hit.match}`);
    count += 1;
  }
  if (count > 0) {
    console.log(`FAIL design-tokens: ${count} violation(s). See guides/design_system_tokens.md.`);
    return 1;
  }
  console.log(
    `OK design-tokens: ${files.length} source file(s) satisfy the design-token rules, ${painting.length} file(s) read only defined tokens.`
  );
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('design-tokens', () => main(process.argv.slice(2)));
