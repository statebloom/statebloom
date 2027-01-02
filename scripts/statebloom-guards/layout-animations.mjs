#!/usr/bin/env node
// scripts/statebloom-guards/layout-animations.mjs — StateBloom animates composited and paint
// properties only (opacity, transform, filter, stroke-dashoffset); see packages/view/DESIGN.md.
// Animating a layout property re-runs layout on every frame instead of compositing a layer.
//
// Usage: node scripts/statebloom-guards/layout-animations.mjs [--root <dir>]   (pnpm run check:layout-animations)
// Exit: 0 clean; 1 a violation; 2 the guard could not run (no source files found).
//
// Scans packages/ui and packages/view: their .css files (except packages/ui/styles.css, which is
// generated from the sources scanned here) and their .ts/.tsx sources (not tests). It flags:
//   1. a CSS `transition:` / `transition-property:` declaration naming a layout property;
//   2. a CSS `@keyframes` block that sets one, unless its only frame is both the first and the last
//      (`from, to { … }`): that holds a state for a time and changes nothing between frames;
//   3. a Tailwind `transition-[<layout property>]` utility in a .ts/.tsx file;
//   4. an object literal in the arguments of an `animate(` call (`el.animate(…)` or a bare
//      `animate(…)`) with a layout property as a key, in camelCase
//      (`maxHeight`) or quoted kebab-case (`'max-height'`), written with a value or as a shorthand
//      (`{ height }`). Keyframes built elsewhere and passed by name are not seen.
// The layout properties: `width`, `height`, `inline-size`, `block-size` and their `max-` forms,
// `top`/`left`/`right`/`bottom`, `inset`, `margin` and `padding` with their longhands, and
// `grid-template` with its longhands. `min-` sizes are not flagged, and neither is
// `transition-all`, which cannot be told apart statically from a safe use (documented as
// discouraged, not blocked).
//
// ALLOWED lists the exceptions, each one file and one declaration as it is reported. An entry whose
// file no longer holds the declaration fails.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { isTestFile, lineOf, listFiles, parseOptions, rootFrom, runGuard } from './lib.mjs';

const ROOTS = ['packages/ui', 'packages/view'];
const GENERATED = new Set(['packages/ui/styles.css']);
/**
 * `{ file, snippet, reason }`. Only for an element that is out of flow and has no content, whose
 * layout moves nothing else.
 */
const ALLOWED = [
  {
    file: 'packages/ui/variants.css',
    snippet: 'transition-property: top, left, width, height',
    reason:
      'The pill of `sliding-selection` (ADR-0049 §8): `anchor()` is only valid in these properties, and the pill is an empty absolute box.',
  },
];
/** A layout property name, kebab-case. See the header for the list. */
const LAYOUT_PROPERTY =
  /^(?:(?:max-)?(?:width|height|inline-size|block-size)|top|left|right|bottom|(?:inset|margin|padding)(?:-[a-z]+)*|grid-template(?:-[a-z]+)?)$/;

/** Whether any whitespace-separated word of `text` is a layout property name. */
function namesLayoutProperty(text) {
  return text.split(/[\s,]+/).some((word) => LAYOUT_PROPERTY.test(word));
}

/**
 * Each `transition`/`transition-property` declaration, at a line start or after `{`/`;`, up to the
 * `;` or `}` that ends it (a declaration may span lines).
 */
function cssTransitions(source) {
  const hits = [];
  for (const m of source.matchAll(/(?:^|[{;])\s*(transition(?:-property)?\s*:[^;}]*)/gm)) {
    const decl = m[1];
    if (namesLayoutProperty(decl.slice(decl.indexOf(':') + 1))) {
      hits.push({
        line: lineOf(source, m.index + m[0].indexOf(decl)),
        snippet: decl.replaceAll(/\s+/g, ' ').trim(),
      });
    }
  }
  return hits;
}

/** Whether a `@keyframes` body has one frame, which is both the first and the last. */
function holdsOneState(frames) {
  const selectors = [...frames.matchAll(/([^{}]+)\{[^{}]*\}/g)].map(([, selector]) =>
    selector.split(',').map((part) => part.trim())
  );
  return (
    selectors.length === 1 &&
    selectors[0].some((at) => at === 'from' || at === '0%') &&
    selectors[0].some((at) => at === 'to' || at === '100%')
  );
}

/** Each balanced `@keyframes name { … }` block, found by brace depth. */
function cssKeyframes(source) {
  const hits = [];
  for (const m of source.matchAll(/@keyframes\s+[\w-]+/g)) {
    let depth = 0;
    let opened = false;
    let i = m.index;
    for (; i < source.length; i += 1) {
      if (source[i] === '{') {
        depth += 1;
        opened = true;
      } else if (source[i] === '}') {
        depth -= 1;
        if (opened && depth === 0) break;
      }
    }
    const body = source.slice(m.index, i + 1);
    const frames = body.slice(body.indexOf('{') + 1, -1);
    const properties = frames.matchAll(/([a-z-]+)\s*:/g);
    if (!holdsOneState(frames) && properties.some(([, name]) => LAYOUT_PROPERTY.test(name))) {
      hits.push({ line: lineOf(source, m.index), snippet: body.replaceAll(/\s+/g, ' ').trim() });
    }
  }
  return hits;
}

/** Each Tailwind arbitrary transition utility naming a layout property. */
function tailwindTransitions(source) {
  const hits = [];
  for (const m of source.matchAll(/\btransition-\[([a-zA-Z0-9,_-]+)\]/g)) {
    if (namesLayoutProperty(m[1].replaceAll('_', ' '))) {
      hits.push({ line: lineOf(source, m.index), snippet: m[0] });
    }
  }
  return hits;
}

/** `source` with each comment's characters blanked and its line breaks kept, so a call or a key
 * named in prose is not scanned and every offset keeps its line. */
function blankComments(source) {
  return source.replaceAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (comment) =>
    comment.replaceAll(/[^\n]/g, ' ')
  );
}

/** The names that stand alone as properties of an object literal in `args`: `{ height, width }`. */
function shorthandKeys(args) {
  // A string or template literal holds no property, whatever braces it spells.
  const code = args.replaceAll(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, '""');
  const open = [];
  const keys = [];
  for (const [token] of code.matchAll(
    /[([{\])}]|(?<=[{,]\s*)(?<![\w$])[A-Za-z_$][\w$]*(?=\s*[,}])/g
  )) {
    if ('([{'.includes(token)) open.push(token);
    else if (')]}'.includes(token)) open.pop();
    else if (open.at(-1) === '{') keys.push(token);
  }
  return keys;
}

/** Each `animate(` call whose argument list holds an object key naming a layout property. */
function animateKeyframes(source) {
  const code = blankComments(source);
  const hits = [];
  for (const m of code.matchAll(/\banimate\s*\(/g)) {
    let depth = 0;
    let end = m.index + m[0].length - 1;
    for (; end < code.length; end += 1) {
      if (code[end] === '(') depth += 1;
      else if (code[end] === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const args = code.slice(m.index + m[0].length, end);
    const written = args.matchAll(/(?:^|[{,\s])['"]?([a-zA-Z][a-zA-Z-]*)['"]?\s*:/g);
    const keys = [...Array.from(written, ([, key]) => key), ...shorthandKeys(args)];
    const layout = keys.find((key) =>
      LAYOUT_PROPERTY.test(key.replaceAll(/[A-Z]/g, (c) => `-${c.toLowerCase()}`))
    );
    if (layout !== undefined) {
      hits.push({
        line: lineOf(source, m.index),
        snippet: `${m[0]}${args}) sets ${layout}`.replaceAll(/\s+/g, ' ').trim(),
      });
    }
  }
  return hits;
}

/** Findings for one file: `{ line, snippet }`. */
export function findViolations(rel, source) {
  if (rel.endsWith('.css')) return [...cssTransitions(source), ...cssKeyframes(source)];
  return [...tailwindTransitions(source), ...animateKeyframes(source)];
}

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const files = listFiles(
    root,
    ROOTS,
    (rel) =>
      !GENERATED.has(rel) && (rel.endsWith('.css') || (/\.tsx?$/.test(rel) && !isTestFile(rel)))
  );
  if (files.length === 0) {
    console.error(
      `layout-animations: no .css/.ts files under ${ROOTS.join(', ')}; refusing to report green.`
    );
    return 2;
  }
  let count = 0;
  for (const rel of files) {
    const unused = new Set(ALLOWED.filter((entry) => entry.file === rel));
    for (const hit of findViolations(rel, readFileSync(join(root, rel), 'utf8'))) {
      const allowed = ALLOWED.find((entry) => entry.file === rel && entry.snippet === hit.snippet);
      if (allowed) {
        unused.delete(allowed);
        continue;
      }
      console.log(
        `FAIL layout-triggering animation in ${rel}:${hit.line}\n     ${hit.snippet.slice(0, 200)}`
      );
      count += 1;
    }
    for (const entry of unused) {
      console.log(`FAIL unused layout-animation exception for ${rel}: ${entry.snippet}`);
      count += 1;
    }
  }
  if (count > 0) {
    console.log(`FAIL layout-animations: ${count} layout-triggering animation(s).`);
    console.log(
      'Only animate composited/paint properties: opacity, transform, filter, stroke-dashoffset.'
    );
    return 1;
  }
  console.log(`OK layout-animations: no layout-triggering animation in ${files.length} file(s).`);
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('layout-animations', () => main(process.argv.slice(2)));
