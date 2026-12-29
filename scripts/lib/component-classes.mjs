// scripts/lib/component-classes.mjs — the `sb:` classes of the published components, read from their
// source. scripts/gen-ui-styles.mjs compiles exactly these into packages/ui/styles.css, and
// packages/ui/styles.node.test.ts checks the file against them.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { blankComments } from './blank-js-comments.mjs';

const SOURCES = ['packages/ui/src', 'packages/view/src'];

/** The text of the shipped component modules without their comments, which name classes too. */
export function componentCode(root) {
  return SOURCES.flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
      .filter((rel) => rel.endsWith('.ts') && !/\.test(?:\.support)?\.ts$/.test(rel))
      .sort()
      .map((rel) => blankComments(readFileSync(join(root, dir, rel), 'utf8')))
  ).join('\n');
}

/**
 * Every run of `code` from an `sb:` to the next white space, one per line, for Tailwind's scanner. The
 * scanner finds where the class ends, since one may hold a quote (`sb:before:content-['']`). A word
 * without the prefix, such as the `flex` of `style.display = 'flex'`, is left out: it is no class.
 */
export const classRuns = (code) =>
  [...new Set(code.match(/(?<![\w-])sb:\S+/g) ?? [])].sort().join('\n');
