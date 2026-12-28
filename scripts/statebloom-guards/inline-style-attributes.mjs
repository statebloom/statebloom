#!/usr/bin/env node
// scripts/statebloom-guards/inline-style-attributes.mjs — `@statebloom/view`, `@statebloom/ui` and
// `@statebloom/devtools` work under `Content-Security-Policy: style-src 'self'`. That policy blocks a
// `style` attribute, whether parsed from markup or written with `setAttribute`, unless the page also
// allows `style-src-attr 'unsafe-inline'`. A blocked attribute fails silently: the element renders
// unstyled while its ARIA state still reports the value. CSSOM writes (`element.style.setProperty`,
// `element.style.left = …`) are allowed, so styles go through them: the `styleProperties` directive in
// a template, or direct CSSOM writes on an element the code already holds.
//
// Usage: node scripts/statebloom-guards/inline-style-attributes.mjs [--root <dir>]   (pnpm run check:inline-style-attributes)
// Exit: 0 clean; 1 a violation; 2 the guard could not run (no source files found).
//
// Flags, in packages/view/src, packages/ui/src and packages/devtools/src (tests excluded, comments
// blanked), across line breaks:
//   1. a `style=` attribute in markup, static (`style="…"`), bound (`style=${…}`) or, inside a tag,
//      unquoted (`<div style=color:red>`);
//   2. a lit `.style=${…}` property binding, which writes a whole declaration string;
//   3. `setAttribute('style', …)`.
// Markup attributes are matched without spaces around `=`: the formatter writes a TypeScript
// assignment as `style = …`, so a variable named `style` is never flagged.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { blankComments } from '../lib/blank-js-comments.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { isTestFile, lineOf, listFiles, parseOptions, rootFrom, runGuard } from './lib.mjs';

const ROOTS = ['packages/view/src', 'packages/ui/src', 'packages/devtools/src'];
/** Each match ends where its finding is reported. */
const RULES = [
  { pattern: /(?<=^|[\s<])style=(?=["'`$])/gm, description: '`style` attribute in markup' },
  {
    // An unquoted value counts only inside a start tag, past its other attributes.
    pattern:
      /<[A-Za-z][^\s<>"'`]*\s(?:(?:[^<>"'`$]|"[^"]*"|'[^']*'|\$\{[^{}]*\}|\$(?!\{))*?(?<=\s))?style=(?=[^\s"'`$>=])/g,
    description: '`style` attribute in markup',
  },
  { pattern: /(?<!\S)\.style=/g, description: '`.style` property binding' },
  { pattern: /\bsetAttribute\(\s*["'`]style["'`]/g, description: "`setAttribute('style', …)`" },
];

/** Findings for one file: `{ line, text, description }`, in line order. */
export function findViolations(source) {
  const code = blankComments(source);
  const lines = source.split('\n');
  const findings = [];
  for (const { pattern, description } of RULES) {
    for (const match of code.matchAll(pattern)) {
      // The tag rule starts at `<`, which may be lines above the attribute it reports.
      const at = match[0].startsWith('<')
        ? match.index + match[0].length - 'style='.length
        : match.index;
      const line = lineOf(code, at);
      findings.push({ line, text: lines[line - 1].trim().slice(0, 160), description });
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const files = listFiles(root, ROOTS, (rel) => /\.[cm]?[jt]sx?$/.test(rel) && !isTestFile(rel));
  if (files.length === 0) {
    console.error(
      `inline-style-attributes: no source files under ${ROOTS.join(', ')}; refusing to report green.`
    );
    return 2;
  }
  let errors = 0;
  for (const rel of files) {
    for (const f of findViolations(readFileSync(join(root, rel), 'utf8'))) {
      console.log(`FAIL ${rel}:${f.line}: ${f.description}\n     ${f.text}`);
      errors += 1;
    }
  }
  if (errors > 0) {
    console.log(`FAIL inline-style-attributes: ${errors} inline style attribute write(s).`);
    console.log(
      "A strict CSP (style-src 'self') blocks them. Write styles through the CSSOM instead:"
    );
    console.log(
      "<div ${styleProperties({ width: '40%' })}> in a template, or element.style.setProperty(…)."
    );
    return 1;
  }
  console.log(
    `OK inline-style-attributes: no style attribute writes in ${files.length} source file(s).`
  );
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('inline-style-attributes', () => main(process.argv.slice(2)));
