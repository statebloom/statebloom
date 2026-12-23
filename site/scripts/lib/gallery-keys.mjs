// gallery-keys.mjs
//
// Reads the keyboard tables of the component gallery for the docs page. Each gallery section
// (examples/gallery/src/sections/<id>.ts) may declare `keys: [{ keys, action }, …]`; the gallery
// renders that array under the demo, and src/pages/components.astro renders the same array as the
// docs' keyboard reference, so there is one source.
//
// The section files import the primitives, which need a DOM, so they cannot be run here. They are
// read as text instead, with a small scanner and no dependency (the CI jobs that run this module's
// test install no `site/` packages). Only
// the top level of the `section` object literal is read, and only plain string literals are
// accepted for `id`, `title`, `group`, `module` and the `keys` rows; a template with substitutions,
// a spread or a variable throws, naming the file. That restriction is stated on
// `GallerySection.keys` in examples/gallery/src/section.ts. Everything else in the file (the
// `render` function, with its templates and expressions) is skipped, not interpreted. The scanner
// does not know regular-expression literals, which no section file contains.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };

/** Past the whitespace and comments at `i`. */
function skipTrivia(text, i) {
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (text.startsWith('//', i)) {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      return i;
    }
  }
}

/** Past the `}` that closes the `${` whose expression starts at `i`, skipping nested code. */
function skipSubstitution(text, i) {
  let depth = 1;
  while (i < text.length) {
    i = skipTrivia(text, i);
    const ch = text[i];
    if (ch === "'" || ch === '"') i = readQuoted(text, i).end;
    else if (ch === '`') i = readTemplate(text, i).end;
    else {
      if (ch === '{') depth += 1;
      if (ch === '}' && (depth -= 1) === 0) return i + 1;
      i += 1;
    }
  }
  return i;
}

/** A '…' or "…" literal starting at `i`: its decoded text and the index after it. */
function readQuoted(text, i) {
  const quote = text[i];
  let value = '';
  for (i += 1; i < text.length && text[i] !== quote; i += 1) {
    if (text[i] === '\\') {
      i += 1;
      value += ESCAPES[text[i]] ?? text[i];
    } else {
      value += text[i];
    }
  }
  return { end: i + 1, value };
}

/** A template literal starting at `i`: its text (null when it has a substitution) and the end. */
function readTemplate(text, i) {
  let value = '';
  let plain = true;
  for (i += 1; i < text.length && text[i] !== '`'; i += 1) {
    if (text[i] === '\\') {
      i += 1;
      value += ESCAPES[text[i]] ?? text[i];
    } else if (text[i] === '$' && text[i + 1] === '{') {
      plain = false;
      i = skipSubstitution(text, i + 2) - 1;
    } else {
      value += text[i];
    }
  }
  return { end: i + 1, value: plain ? value : null };
}

/**
 * The token at `i` (after trivia): a string literal (`type: 'string'`, `value` null for a template
 * with a substitution), a word (identifier or number), or one punctuation character.
 */
function next(text, from) {
  const i = skipTrivia(text, from);
  if (i >= text.length) return { end: i, start: i, type: 'eof', value: '' };
  const ch = text[i];
  if (ch === "'" || ch === '"') return { start: i, type: 'string', ...readQuoted(text, i) };
  if (ch === '`') return { start: i, type: 'string', ...readTemplate(text, i) };
  const word = /^[\w$]+/.exec(text.slice(i, i + 80));
  if (word) return { end: i + word[0].length, start: i, type: 'word', value: word[0] };
  return { end: i + 1, start: i, type: 'punct', value: ch };
}

const OPEN = new Set(['{', '[', '(']);
const CLOSE = new Set(['}', ']', ')']);

/** The index after the value that starts at `i` and ends at the next `,` or closer at depth 0. */
function skipValue(text, i) {
  let depth = 0;
  for (;;) {
    const token = next(text, i);
    if (token.type === 'eof') return token.start;
    if (token.type === 'punct') {
      if (depth === 0 && (token.value === ',' || CLOSE.has(token.value))) return token.start;
      if (OPEN.has(token.value)) depth += 1;
      if (CLOSE.has(token.value)) depth -= 1;
    }
    i = token.end;
  }
}

/** The properties of the object literal whose `{` is at `open`: name → { start, end } of the value. */
function properties(text, open, file) {
  const found = new Map();
  let i = open + 1;
  for (;;) {
    let token = next(text, i);
    if (token.type === 'punct' && token.value === '}') return found;
    if (token.type === 'eof') throw new Error(`${file}: an object literal is not closed.`);
    if (token.type === 'punct' && token.value === ',') {
      i = token.end;
      continue;
    }
    const nameToken = token;
    token = next(text, nameToken.end);
    if (
      (nameToken.type !== 'word' && nameToken.type !== 'string') ||
      !(token.type === 'punct' && token.value === ':')
    ) {
      // A method, a shorthand property or a spread: nothing this module reads. Skip it.
      i = skipValue(text, nameToken.start);
      continue;
    }
    const start = skipTrivia(text, token.end);
    const end = skipValue(text, start);
    found.set(nameToken.value, { end, start });
    i = end;
  }
}

function stringAt(text, range, label, file) {
  const token = range === undefined ? null : next(text, range.start);
  if (token === null || token.type !== 'string' || token.value === null || token.end > range.end) {
    throw new Error(`${file}: \`${label}\` must be a plain string literal.`);
  }
  return token.value;
}

function keyRow(text, start, file) {
  if (next(text, start).value !== '{') {
    throw new Error(`${file}: every entry of \`section.keys\` must be an object literal.`);
  }
  const row = properties(text, next(text, start).start, file);
  return {
    action: stringAt(text, row.get('action'), 'section.keys[].action', file),
    keys: stringAt(text, row.get('keys'), 'section.keys[].keys', file),
  };
}

/** The rows of the array literal at `range`. */
function keyRows(text, range, file) {
  const open = next(text, range.start);
  if (open.value !== '[') throw new Error(`${file}: \`section.keys\` must be an array literal.`);
  const rows = [];
  let i = open.end;
  for (;;) {
    const token = next(text, i);
    if (token.type === 'punct' && token.value === ']') return rows;
    if (token.type === 'eof') throw new Error(`${file}: \`section.keys\` is not closed.`);
    if (token.type === 'punct' && token.value === ',') {
      i = token.end;
      continue;
    }
    rows.push(keyRow(text, token.start, file));
    i = skipValue(text, token.start);
  }
}

/**
 * The `section` of one section file: `{ group, id, keys, module, summary, title }`, with `keys` an
 * empty array when the section declares none.
 */
export function parseSection(sourceText, file) {
  const declaration = /(?:^|\n)[ \t]*(?:export\s+)?const\s+section\b[^=\n]*=\s*\{/.exec(sourceText);
  if (declaration === null) throw new Error(`${file}: no \`export const section = { … }\` found.`);
  const object = properties(sourceText, declaration.index + declaration[0].length - 1, file);
  const keys = object.get('keys');
  return {
    group: stringAt(sourceText, object.get('group'), 'section.group', file),
    id: stringAt(sourceText, object.get('id'), 'section.id', file),
    keys: keys === undefined ? [] : keyRows(sourceText, keys, file),
    module: stringAt(sourceText, object.get('module'), 'section.module', file),
    summary: stringAt(sourceText, object.get('summary'), 'section.summary', file),
    title: stringAt(sourceText, object.get('title'), 'section.title', file),
  };
}

/** The `GalleryGroup` members of examples/gallery/src/section.ts, in page order. */
export function parseGroupOrder(sourceText) {
  const declaration = /export\s+type\s+GalleryGroup\s*=([^;]*);/.exec(sourceText);
  if (declaration === null) throw new Error('section.ts: no `GalleryGroup` type found.');
  const members = [...declaration[1].matchAll(/'([^']*)'/g)].map((match) => match[1]);
  if (members.length === 0) throw new Error('section.ts: `GalleryGroup` has no string members.');
  return members;
}

/**
 * Every section, in the gallery's page order (by group, then by title). `galleryDir` is
 * examples/gallery. `groups` is the page order of the groups, from `GalleryGroup` in section.ts.
 */
export function loadGallerySections(galleryDir) {
  const srcDir = path.join(galleryDir, 'src');
  const sectionsDir = path.join(srcDir, 'sections');
  const groups = parseGroupOrder(readFileSync(path.join(srcDir, 'section.ts'), 'utf8'));
  const sections = readdirSync(sectionsDir)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => parseSection(readFileSync(path.join(sectionsDir, name), 'utf8'), name));
  return {
    groups,
    sections: sections.toSorted(
      (a, b) =>
        groups.indexOf(a.group) - groups.indexOf(b.group) || a.title.localeCompare(b.title, 'en')
    ),
  };
}

/** Every section that declares keys, in the gallery's page order. */
export function loadGalleryKeys(galleryDir) {
  return loadGallerySections(galleryDir).sections.filter((section) => section.keys.length > 0);
}
