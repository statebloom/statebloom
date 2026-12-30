// scripts/lib/statebloom-doc-refs.mjs: find the files and `just` recipes that shipped docs name and
// the repository does not have.
//
// What is checked, in code spans (`…`, `<code>…</code>`) and, for recipes, fenced blocks:
//   - path: a token that starts with a top-level repository directory (`scripts/…`, `packages/…`,
//     `guides/…`, `adrs/…`, `examples/…`, `site/…`, `.github/…`) must exist under the root. A token
//     with a glob, a placeholder or a `dist`/`node_modules` segment is not a path claim and is skipped,
//     as are the generated, gitignored outputs `gen:api` writes (`GENERATED_ARTIFACTS`).
//   - name: a bare file name with a documentation or source extension (`hello-view.ts`,
//     `design_system_custom_theme_recipe.md`) must be the name of some file in the repository.
//   - just: `just <recipe>` must name a recipe or alias in the root `justfile`.
// Existing misses are recorded per file in a baseline that only shrinks, the same way the
// prose ceilings are (`scripts/check-statebloom-prose.mjs`).
//
// Pure Node stdlib: the standalone StateBloom repository runs this file too.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GENERATED_ARTIFACTS } from './statebloom-generated.mjs';

const TOP_DIRS = ['scripts', 'packages', 'guides', 'adrs', 'examples', 'site', '.github'];
const PATH_START = new RegExp(
  `^(?:${TOP_DIRS.map((d) => d.replace('.', String.raw`\.`)).join('|')})/`
);
const BARE_NAME = /^[A-Za-z][\w.-]*\.(?:md|ts|mjs|json|css|astro|yml|html)$/;
const RECIPE = /^[A-Za-z][\w-]*$/;
// Files adopters create in their own projects; a doc names them without the repository having one.
const ADOPTER_FILES = new Set(['CLAUDE.md', 'AGENTS.md', 'GEMINI.md']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.astro', 'coverage']);

const blank = (s) => s.replaceAll(/[^\n]/g, ' ');

const lineOf = (text, index) => {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++;
  return line;
};

/**
 * The code a doc quotes: `{ text, line, fenced }` for each inline span and each fenced block line.
 * Markdown and Astro are both handled: Astro's `<code>` and `<pre>` elements count as spans.
 */
function codeSpans(path, text) {
  const spans = [];
  let rest = text;
  if (!path.endsWith('.astro')) {
    // Fenced blocks, line by line; their content is recorded and blanked so inline matching cannot
    // pair a backtick inside one with a backtick outside.
    /** @type {string | null} */
    let fence = null;
    const lines = text.split('\n');
    rest = lines
      .map((line, i) => {
        const m = /^\s*(```+|~~~+)/.exec(line);
        if (fence === null) {
          if (m) {
            fence = m[1][0];
            return blank(line);
          }
          return line;
        }
        if (m && m[1][0] === fence) {
          fence = null;
          return blank(line);
        }
        spans.push({ text: line, line: i + 1, fenced: true });
        return blank(line);
      })
      .join('\n');
    for (const m of rest.matchAll(/`([^`]{1,200})`/g)) {
      spans.push({ text: m[1], line: lineOf(rest, m.index), fenced: false });
    }
  } else {
    for (const m of rest.matchAll(/<code\b[^>]*>([\s\S]*?)<\/code>/g)) {
      spans.push({
        text: m[1].replaceAll(/<[^>]*>/g, ''),
        line: lineOf(rest, m.index),
        fenced: m[1].includes('\n'),
      });
    }
  }
  return spans.toSorted((a, b) => a.line - b.line);
}

/** `token` without trailing punctuation, a `:line` suffix or a `#anchor`. */
const clean = (token) =>
  token
    .replace(/[,.;:)\]'"]+$/, '')
    .replace(/:\d+(?:-\d+)?$/, '')
    .replace(/#.*$/, '');

const isGlobOrPlaceholder = (token) => /[*{<$…@~|=()[\]'"`]|https?:/.test(token);

/**
 * The references a doc makes: `[{ kind: 'path' | 'name' | 'just', ref, line }]`, each `(kind, ref)`
 * once per file.
 */
export function extractReferences(path, text) {
  const seen = new Set();
  const found = [];
  const add = (kind, ref, line) => {
    const key = `${kind}:${ref}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ kind, ref, line });
  };
  for (const span of codeSpans(path, text)) {
    const tokens = span.text.split(/\s+/).filter((t) => t !== '');
    tokens.forEach((raw, i) => {
      if (raw === 'just' && tokens[i + 1] !== undefined && RECIPE.test(clean(tokens[i + 1]))) {
        add('just', clean(tokens[i + 1]), span.line);
        return;
      }
      const token = clean(raw);
      if (token === '' || isGlobOrPlaceholder(token) || /^[.-]/.test(token)) return;
      if (PATH_START.test(token)) {
        if (!/(^|\/)(dist|node_modules)(\/|$)/.test(token)) add('path', token, span.line);
      } else if (
        !span.fenced &&
        !token.includes('/') &&
        BARE_NAME.test(token) &&
        !ADOPTER_FILES.has(token)
      ) {
        add('name', token, span.line);
      }
    });
  }
  return found;
}

/** The names of every file under `root` (build output and dependencies skipped), as a Set. */
export function fileNameIndex(root) {
  const names = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name));
      } else {
        names.add(entry.name);
      }
    }
  };
  walk(root);
  for (const file of GENERATED_ARTIFACTS.files) names.add(file.split('/').at(-1));
  return names;
}

/** The recipe and alias names a `justfile` defines. */
export function justRecipes(justfileText) {
  const names = new Set();
  for (const line of justfileText.split('\n')) {
    const alias = /^alias\s+([A-Za-z][\w-]*)\s*:=/.exec(line);
    if (alias) names.add(alias[1]);
    const recipe = /^@?([A-Za-z_][\w-]*)\b[^\n:=]*:(?!=)/.exec(line);
    if (recipe && !['set', 'import', 'mod', 'export'].includes(recipe[1])) names.add(recipe[1]);
  }
  return names;
}

const isGeneratedPath = (root, ref) =>
  GENERATED_ARTIFACTS.dirs.some((dir) => ref === dir || ref.startsWith(`${dir}/`)) ||
  GENERATED_ARTIFACTS.files.includes(ref) ||
  (ref.endsWith('/') && existsSync(join(root, ref.slice(0, -1))));

/**
 * The references in `text` that nothing in `root` satisfies: `[{ kind, ref, line }]`.
 *
 * @param {string} path
 * @param {string} text
 * @param {{ root: string, names: Set<string>, recipes: Set<string> }} context
 */
export function missingReferences(path, text, context) {
  const { root, names, recipes } = context;
  return extractReferences(path, text).filter(({ kind, ref }) => {
    if (kind === 'just') return !recipes.has(ref);
    if (kind === 'name') return !names.has(ref);
    // A path is relative to the repository root or to the directory of the doc that names it.
    return (
      !existsSync(join(root, ref)) &&
      !existsSync(join(root, dirname(path), ref)) &&
      !isGeneratedPath(root, ref)
    );
  });
}

/** `{ names, recipes }` for `root`: the file-name index and the justfile's recipes (empty with no justfile). */
export function referenceContext(root) {
  const justfile = join(root, 'justfile');
  return {
    root,
    names: fileNameIndex(root),
    recipes: existsSync(justfile) ? justRecipes(readFileSync(justfile, 'utf8')) : new Set(),
  };
}

// --- baseline --------------------------------------------------------------------------------------

/** `{ [path]: ['kind:ref', …] }` for the misses of each file, for a baseline. */
export function referenceKeys(missesByFile) {
  const out = {};
  for (const [path, misses] of missesByFile) {
    if (misses.length > 0) out[path] = misses.map(({ kind, ref }) => `${kind}:${ref}`).toSorted();
  }
  return out;
}

/**
 * Violations of `missesByFile` (`Map<path, miss[]>`) against `baseline` (`{ [path]: keys }`): a miss
 * the baseline does not list, and a baseline entry that no longer matches a miss (fix the entry:
 * `--update-baseline` drops it).
 */
export function evaluateReferences(missesByFile, baseline) {
  const violations = [];
  for (const [path, misses] of missesByFile) {
    const allowed = new Set(baseline[path] ?? []);
    for (const miss of misses) {
      if (!allowed.has(`${miss.kind}:${miss.ref}`)) {
        violations.push({ path, line: miss.line, kind: miss.kind, ref: miss.ref, stale: false });
      }
    }
  }
  for (const [path, keys] of Object.entries(baseline)) {
    const present = new Set(
      (missesByFile.get(path) ?? []).map((miss) => `${miss.kind}:${miss.ref}`)
    );
    for (const key of keys) {
      if (!present.has(key)) {
        const [kind, ...rest] = key.split(':');
        violations.push({ path, line: 0, kind, ref: rest.join(':'), stale: true });
      }
    }
  }
  return violations;
}

/** The baseline with every entry that no longer matches a miss removed; it never adds one. */
export function lowerReferenceBaseline(missesByFile, baseline) {
  const out = {};
  for (const [path, keys] of Object.entries(baseline)) {
    const present = new Set(
      (missesByFile.get(path) ?? []).map((miss) => `${miss.kind}:${miss.ref}`)
    );
    const kept = keys.filter((key) => present.has(key));
    if (kept.length > 0) out[path] = kept;
  }
  return out;
}

/** One line per violation, in `file:line: message` form. */
export function describeViolation({ path, line, kind, ref, stale }) {
  if (stale) {
    return `${path}: baseline lists ${kind} \`${ref}\`, which is no longer missing; run --update-baseline`;
  }
  const what =
    kind === 'just'
      ? `\`just ${ref}\` is not a recipe in the justfile`
      : kind === 'name'
        ? `\`${ref}\` is not the name of any file in the repository`
        : `\`${ref}\` does not exist`;
  return `${path}:${line}: ${what}`;
}
