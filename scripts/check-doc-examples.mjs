#!/usr/bin/env node
// scripts/check-doc-examples.mjs: fail when a utility or layout class the shipped docs show compiles
// to nothing against the shipped tokens and layout.css.
//
// The docs name utility classes in prose and in examples (`bg-success-strong`, `data-[selected]:bg-
// accent-soft`). A class that no token bridges (`bg-success`, `bg-accent`) is silently dropped by
// Tailwind, so a designer who copies it gets an unstyled element and no error. This check collects
// the classes from the published docs (scripts/lib/statebloom-doc-examples.mjs says which ones
// count), compiles them with the same Tailwind the shipped stylesheet is built with, against
// `packages/ui/tokens.css`, `variants.css` and `layout.css` (`compileTailwind` in
// scripts/statebloom-guards/design-tokens.mjs), and fails on each one with no rule.
//
// A doc may show a class that does not exist, to say that it does not (`bg-success` compiles to
// nothing). Those are listed with a reason in scripts/doc-examples-exceptions.json; an entry whose
// class now compiles, or that the doc no longer shows, fails so the list cannot go stale.
//
// Usage: node scripts/check-doc-examples.mjs [--root DIR] [--exceptions FILE]   (pnpm run check:doc-examples)
// Exit: 0 clean; 1 a class compiles to nothing or an exception is stale; 2 the check could not run.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isEntryPoint } from './lib/entry-point.mjs';
import { documentedClasses } from './lib/statebloom-doc-examples.mjs';
import { corpusOf } from './lib/statebloom-prose.mjs';
import { compileTailwind, hasRule } from './statebloom-guards/design-tokens.mjs';
import { parseOptions, REPO_ROOT, runGuard } from './statebloom-guards/lib.mjs';

const TOKENS_CSS = 'packages/ui/tokens.css';
const VARIANTS_CSS = 'packages/ui/variants.css';
const LAYOUT_CSS = 'packages/ui/layout.css';
const EXCEPTIONS_REL = 'scripts/doc-examples-exceptions.json';
// Shipped docs outside the prose corpus that show classes: the scaffold's own pages.
const EXTRA_DOCS = [
  'packages/create-statebloom/template/README.md',
  'packages/create-statebloom/template/AGENTS.md',
  'packages/create-statebloom/template-app/README.md',
];

/**
 * Compile `docs` (`Map<path, text>`) and return what fails: `{ missing: [{ path, line, cls }],
 * stale: [{ path, cls, why }] }`. `exceptions` is `{ [path]: [{ class, reason }] }`.
 *
 * @param {{ docs: Map<string, string>, stylesheets: string[], exceptions?: Record<string, { class: string, reason: string }[]> }} input
 */
export async function checkDocExamples({ docs, stylesheets, exceptions = {} }) {
  // A colour token also goes by the name of its Tailwind key (`accent-soft` for --color-accent-soft).
  const tokenNames = new Set(
    stylesheets.flatMap((css) =>
      [...css.matchAll(/(?<![\w-])--([a-z0-9-]+)\s*:/g)].flatMap(([, name]) => [
        name,
        name.replace(/^color-/, ''),
      ])
    )
  );
  const shown = new Map(
    [...docs].map(([path, text]) => [path, documentedClasses(text, tokenNames)])
  );
  const all = new Set([...shown.values()].flatMap((list) => list.map(({ cls }) => cls)));
  const css = await compileTailwind(all, stylesheets);
  const compiles = (cls) => hasRule(css, cls);

  const missing = [];
  for (const [path, list] of shown) {
    const allowed = new Set((exceptions[path] ?? []).map((entry) => entry.class));
    for (const { cls, line } of list) {
      if (!compiles(cls) && !allowed.has(cls)) missing.push({ path, line, cls });
    }
  }
  const stale = [];
  for (const [path, entries] of Object.entries(exceptions)) {
    const present = new Set((shown.get(path) ?? []).map(({ cls }) => cls));
    for (const { class: cls } of entries) {
      if (!present.has(cls)) stale.push({ path, cls, why: 'the doc no longer shows it' });
      else if (compiles(cls)) stale.push({ path, cls, why: 'it compiles now' });
    }
  }
  return { missing, stale };
}

async function main(argv) {
  const options = parseOptions(argv, ['root', 'exceptions']);
  const root = options.root === undefined ? REPO_ROOT : resolve(options.root);
  const exceptionsPath =
    options.exceptions === undefined ? join(root, EXCEPTIONS_REL) : resolve(options.exceptions);
  const tokens = join(root, TOKENS_CSS);
  const variants = join(root, VARIANTS_CSS);
  const layout = join(root, LAYOUT_CSS);
  for (const needed of [tokens, variants, layout]) {
    if (!existsSync(needed)) {
      console.error(
        `check-doc-examples: ${needed} does not exist, so there is nothing to compile against.`
      );
      return 2;
    }
  }
  const corpus = corpusOf(root);
  if (corpus.size === 0) {
    console.error(
      `check-doc-examples: no shipped docs found under ${root}; refusing to report green.`
    );
    return 2;
  }
  const docs = new Map([...corpus].map(([key, abs]) => [key, readFileSync(abs, 'utf8')]));
  for (const rel of EXTRA_DOCS) {
    if (existsSync(join(root, rel))) docs.set(rel, readFileSync(join(root, rel), 'utf8'));
  }
  const exceptions = existsSync(exceptionsPath)
    ? (JSON.parse(readFileSync(exceptionsPath, 'utf8')).files ?? {})
    : {};

  const { missing, stale } = await checkDocExamples({
    docs,
    stylesheets: [tokens, variants, layout].map((file) => readFileSync(file, 'utf8')),
    exceptions,
  });
  for (const { path, line, cls } of missing) {
    console.log(
      `FAIL ${path}:${line}: \`${cls}\` compiles to no rule against packages/ui/tokens.css and layout.css`
    );
  }
  for (const { path, cls, why } of stale) {
    console.log(
      `FAIL ${path}: exception for \`${cls}\` is stale: ${why}; remove it from ${EXCEPTIONS_REL}`
    );
  }
  if (missing.length + stale.length > 0) {
    console.log(
      `FAIL check-doc-examples: ${missing.length} class(es) compile to nothing, ${stale.length} stale exception(s). Fix the doc, or list a deliberate non-example with its reason in ${EXCEPTIONS_REL}.`
    );
    return 1;
  }
  console.log(`OK check-doc-examples: the documented classes of ${docs.size} doc(s) compile.`);
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('check-doc-examples', () => main(process.argv.slice(2)));
