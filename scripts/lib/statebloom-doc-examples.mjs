// scripts/lib/statebloom-doc-examples.mjs: find the Tailwind utility classes the shipped docs show,
// so `scripts/check-doc-examples.mjs` can compile them against the shipped tokens and fail on one
// that produces no rule (`bg-success` when only `bg-success-strong` exists).
//
// The layout classes of `packages/ui/layout.css` (`sb-stack`) in a `class="…"` value count as well: a
// misspelled one is as silent as a missing utility.
//
// Which classes count as documented:
//   - the classes in a `class="…"`, `class: '…'` or `tabClass: '…'` value in a doc, in a fenced block
//     or an inline span;
//   - an inline code span that is exactly one class (`bg-success-strong`, `data-[selected]:bg-surface`).
// Of those, only a class whose utility comes from a theme-derived family is checked
// (`UTILITY_FAMILIES`: colour, shadow, ring, outline, radius, duration, ease and z-index). Spacing,
// sizing and layout utilities (`p-2`, `flex`) come from Tailwind's own theme, and a class of the
// reader's own (`my-card`) is not a utility, so neither is a claim about these tokens. A token with
// a placeholder (`${…}`, `…`, `*`, `<`) is skipped.
//
// Pure Node stdlib apart from the file reads the caller does; no Tailwind here.

const UTILITY_FAMILIES = [
  'bg',
  'text',
  'border',
  'ring',
  'outline',
  'fill',
  'stroke',
  'shadow',
  'divide',
  'decoration',
  'caret',
  'accent',
  'placeholder',
  'from',
  'via',
  'to',
  'rounded',
  'duration',
  'ease',
  'z',
];
const BASE = new RegExp(`^!?(?:${UTILITY_FAMILIES.join('|')})-[a-z\\[]`);
const PLACEHOLDER = /[${}<>…*\\|="'.]/;
const CSS_PROPERTY =
  /^(?:border|outline|ring|stroke|fill|bg|divide|text)-(?:style|width|color|line|offset|radius|collapse|spacing|linecap|linejoin|rule|opacity|image|position|size|align|transform|indent|overflow|shadow|wrap)$|^text-decoration(?:-line|-color|-style)?$/;
const CLASS_VALUE = /(?:\bclass|\b\w+Class)\s*[:=]\s*(["'])((?:(?!\1).)*)\1/g;
// Only in a class value: `sb-button` in a code span names an element.
const LAYOUT_CLASS = /^sb-[a-z-]+$/;
const CODE_SPAN = /`([^`\n]{1,200})`|<code\b[^>]*>([^<]{1,200})<\/code>/g;

const lineOf = (text, index) => {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++;
  return line;
};

/** The utility part of a class: what follows its last variant, `data-[a:b]:bg-x` giving `bg-x`. */
export function utilityOf(token) {
  let depth = 0;
  let cut = -1;
  for (let i = 0; i < token.length; i++) {
    const ch = token[i];
    if (ch === '[') depth++;
    else if (ch === ']') depth--;
    else if (ch === ':' && depth === 0) cut = i;
  }
  return token.slice(cut + 1);
}

/** Whether `token` is a class this check compiles: a theme-derived utility, with no placeholder. */
export function isCheckedClass(token) {
  return !PLACEHOLDER.test(token) && BASE.test(utilityOf(token));
}

/**
 * The classes a doc shows, `[{ cls, line }]`, each class once per file (first line).
 *
 * @param {string} text
 * @param {Set<string>} [tokenNames] CSS custom property names without `--`; an inline span that is
 *   one of them names a token, not a class
 */
export function documentedClasses(text, tokenNames = new Set()) {
  const found = new Map();
  const add = (token, index) => {
    if (!found.has(token)) found.set(token, lineOf(text, index));
  };
  for (const m of text.matchAll(CLASS_VALUE)) {
    for (const token of m[2].split(/\s+/)) {
      if (LAYOUT_CLASS.test(token) || isCheckedClass(token)) add(token, m.index);
    }
  }
  for (const m of text.matchAll(CODE_SPAN)) {
    const span = (m[1] ?? m[2]).trim();
    if (!/\s/.test(span) && !tokenNames.has(span) && !CSS_PROPERTY.test(span)) {
      if (isCheckedClass(span)) add(span, m.index);
    }
  }
  return [...found].map(([cls, line]) => ({ cls, line })).sort((a, b) => a.line - b.line);
}
