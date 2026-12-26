#!/usr/bin/env node
// scripts/statebloom-guards/aria-styling.mjs — ARIA attributes are an accessibility channel, not a
// styling hook (adrs/0008-headless-state-exposure-styling-contract.md §9). State the library writes
// is styled off a `data-*` attribute or a `:state()`. An ARIA attribute may be styled only where the
// application writes it as the input; ALLOWED lists every such place.
//
// Usage: node scripts/statebloom-guards/aria-styling.mjs [--root <dir>]   (pnpm run check:aria-styling)
// Exit: 0 clean; 1 a violation; 2 the guard could not run (no files found).
//
// Flags, in packages/ui (its TypeScript, `tokens.css`, `variants.css`, the generated `styles.css` and
// `themes/`) and packages/view/src (tests excluded):
//   in every file, a Tailwind variant     `aria-expanded:…`, `aria-[haspopup=menu]:…`, also behind
//                                         `group-`, `peer-`, `has-`, `not-` or `in-`
//   in TypeScript, an arbitrary variant   `[&[aria-expanded=true]]:…`, `has-[[aria-checked]]:…`
//   in CSS, an attribute selector         `.f[aria-expanded='true'] { … }`
// A selector passed to a DOM query (`querySelector('[aria-label]')`) is not styling and passes.
// `aria-invalid` is stricter, because validity can be reflected through `ElementInternals`, which
// writes no attribute: `[aria-invalid…` and `aria-[invalid…` are flagged anywhere, and ALLOWED cannot
// permit them (§5).
// CSS is scanned with its block comments removed. In TypeScript a line that starts a comment (`//`,
// `/*`, or a `*` followed by a space or `/`, a JSDoc line) is skipped; a `*[aria-invalid]` rule is
// not a comment.
// A clean run reports how many allowed uses it saw, so green carries evidence.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { isTestFile, listFiles, parseOptions, rootFrom, runGuard } from './lib.mjs';

const ROOTS = ['packages/ui', 'packages/view/src'];
/**
 * The ARIA attributes a file may style. The application writes `aria-disabled` on a menu or menubar
 * item, which the elements read, and `aria-pressed` and `aria-disabled` on a button. `styles.css` is
 * compiled from these files.
 */
const ALLOWED = new Map([
  ['packages/ui/src/button.ts', ['aria-disabled', 'aria-pressed']],
  ['packages/ui/src/menu.ts', ['aria-disabled']],
  ['packages/ui/styles.css', ['aria-disabled', 'aria-pressed']],
]);
// A comment line in TypeScript. A bare `*` followed by anything else is the universal selector.
const COMMENT_LINE = /^\s*(?:\/\/|\*(?:\s|\/|$)|\/\*)/;
// `aria-x:`, `aria-x/name:` or `aria-[x…`, after any variant prefix.
const VARIANT = /(?<![\w$])aria-(?:([a-z]+)(?:\/[\w-]+)?:(?=\S)|\[([a-z]+))/g;
const SELECTOR = /\[\s*aria-([a-z]+)/g;

/** `css` with every `/* … *\/` block comment blanked out, newlines kept so line numbers hold. */
function blankBlockComments(css) {
  return css.replaceAll(/\/\*[\s\S]*?\*\//g, (comment) => comment.replaceAll(/[^\n]/g, ' '));
}

/**
 * Whether the `[` at `at` is nested in the brackets of a Tailwind variant: an enclosing `[…]` with no
 * white space in it, followed by `:` or `/name:`. A CSS selector never nests brackets.
 */
function inArbitraryVariant(line, at) {
  let start = -1;
  for (let i = at - 1, closed = 0; i >= 0 && !/\s/.test(line[i]); i -= 1) {
    if (line[i] === ']') closed += 1;
    else if (line[i] === '[' && closed > 0) closed -= 1;
    else if (line[i] === '[') start = i;
  }
  if (start < 0) return false;
  let depth = 0;
  for (let i = start; i < line.length && !/\s/.test(line[i]); i += 1) {
    if (line[i] === '[') depth += 1;
    else if (line[i] === ']') depth -= 1;
    if (depth === 0) return /^(?:\/[\w-]+)?:\S/.test(line.slice(i + 1));
  }
  return false;
}

/** The uses of ARIA as a styling hook in one file: `{ line, attribute, text, allowed }[]`. */
export function scanFile(rel, source) {
  const css = rel.endsWith('.css');
  const uses = [];
  const lines = (css ? blankBlockComments(source) : source).split('\n');
  lines.forEach((line, index) => {
    if (!css && COMMENT_LINE.test(line)) return;
    const found = [...line.matchAll(VARIANT)].map((m) => [m[1] ?? m[2], m.index]);
    for (const { 1: name, index: at } of line.matchAll(SELECTOR)) {
      if (css || name === 'invalid' || inArbitraryVariant(line, at)) found.push([name, at]);
    }
    for (const [name, at] of found) {
      const attribute = `aria-${name}`;
      uses.push({
        line: index + 1,
        attribute,
        text: line.slice(Math.max(0, at - 40), at + 80).trim(),
        allowed: name !== 'invalid' && (ALLOWED.get(rel)?.includes(attribute) ?? false),
      });
    }
  });
  return uses;
}

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const files = listFiles(root, ROOTS, (rel) => /\.(?:tsx?|css)$/.test(rel) && !isTestFile(rel));
  if (files.length === 0) {
    console.error(
      `aria-styling: no .ts/.tsx/.css files under ${ROOTS.join(', ')}; refusing to report green.`
    );
    return 2;
  }
  let errors = 0;
  let allowed = 0;
  for (const rel of files) {
    for (const use of scanFile(rel, readFileSync(join(root, rel), 'utf8'))) {
      if (use.allowed) {
        allowed += 1;
        continue;
      }
      console.log(`FAIL ${rel}:${use.line}: styling keyed on ${use.attribute}\n     ${use.text}`);
      errors += 1;
    }
  }
  console.log(`Scanned ${files.length} file(s); found ${allowed} allowed ARIA styling use(s).`);
  if (errors > 0) {
    console.log(`FAIL aria-styling: ${errors} use(s) of an ARIA attribute as a styling hook.`);
    console.log(
      'Keep the ARIA attribute and write a data-* attribute (or a :state() on a custom element) from'
    );
    console.log(
      'the same value, then style that: data-[state=open]:…, data-[disabled]:…, data-[invalid]:… (ADR-0008).'
    );
    return 1;
  }
  console.log('OK aria-styling: ARIA is styled only where the application writes it as the input.');
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('aria-styling', () => main(process.argv.slice(2)));
