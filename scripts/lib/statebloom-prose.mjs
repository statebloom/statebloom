// scripts/lib/statebloom-prose.mjs: measure StateBloom's published prose for the tells readers
// associate with machine-written text, and judge the measurements against a per-file ceiling.
//
// What is measured, per file:
//   - em-dash density: em-dashes per 1,000 words of prose (code, tags and front matter are masked);
//   - pattern hits: a few constructions that read as boilerplate (`PATTERNS` below), among them the
//     rhetorical contrast "X, not Y" (rule `x-not-y`).
//
// How it is judged (the full rule is in the project's code-quality standards):
//   - a file listed in the baseline may not get worse than its recorded ceiling;
//   - a file absent from the baseline is held to `NEW_FILE_MAX_PER_1000` and zero pattern hits;
//   - the baseline only ratchets down (`lowerBaseline`).
//
// Pure Node stdlib, no application imports: everything it needs is in `scripts/` next to it. Reads files only; no git, clock or network.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// A new file may carry up to this many em-dashes per 1,000 words. Measured 2026-12-04 over the 48
// files of the corpus (prose only, code and markup masked): 18 files sit at or below 2 per 1,000
// words (the four DESIGN docs, the view and ui READMEs, the authoring contract, pages with no
// dashes), 19 at or below 5, the median is 12.5, the worst is 31.2, and 15 files are above 17. 5.0
// admits every file that already reads plainly, with room for an occasional aside, and rejects the
// pages that triggered the review (the coming-from-* pages, concepts, getting-started and the
// testing and boundaries READMEs, all above 17).
export const NEW_FILE_MAX_PER_1000 = 5;

// A file shorter than this is measured as if it had this many words, so one dash in a 100-word
// README is not a density of 10.
export const MIN_WORDS = 500;

// Baseline ceilings are stored rounded up to this many decimals, so a file at its measured value
// always passes.
const DENSITY_DECIMALS = 2;

const EM_DASH = /—|&mdash;|&#8212;|&#x2014;/g;

// A contrast whose "not" side is code names an identifier ("`dblclick`, not `onDoubleClick`"): the
// contrast is the information, so the rule leaves it alone. `index` is the offset just after "not";
// the match does not run on into the next words because `prose` has code spans blanked, so the side
// is read from `text`, the file as written (offsets agree).
const CODE_SIDE = /\s+(?:`|<code\b)/iy;
const notSideIsCode = (text, index) => {
  CODE_SIDE.lastIndex = index;
  return CODE_SIDE.test(text);
};

// ADRs record a decision at a date and are not reworded.
const isAdr = (path) => path.startsWith('adrs/');

// Constructions that read as boilerplate. Matched over prose with line breaks kept as whitespace, so
// a sentence wrapped across lines still matches; the reported line is the match's first line. A rule
// may carry `accept(match, text, path)`, which drops a match when it returns false.
export const PATTERNS = [
  {
    rule: 'x-not-y',
    // The match is a few characters; the report shows the whole line.
    showLine: true,
    // "Islands, not server rendering", "a suite — not a claim". "not just/only ..." belongs to
    // `not-x-but-y`.
    re: /(?:,|—|&mdash;|&#8212;|&#x2014;)\s*not(?=\s)(?!\s+(?:just|only|merely|simply)\b)/giu,
    accept: (m, text, path) => !isAdr(path) && !notSideIsCode(text, m.index + m[0].length),
  },
  {
    rule: 'n-things-and-the-one',
    // "Three tests, and the third ...", "five pieces, and the one that ..."
    re: /\b(?:two|three|four|five|six|seven|eight|nine|ten|\d+)\s+[\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,3},\s+(?:and|but)\s+the\s+(?:one|first|second|third|fourth|fifth|last|other)\b|,\s+and\s+the\s+one\s+(?:that|which|who)\b/giu,
  },
  {
    rule: 'not-x-but-y',
    // "not just X but Y", "not only X but Y"
    re: /\bnot\s+(?:just|only|merely|simply)\b[^.!?;]{0,80}?\bbut\b/giu,
  },
  {
    rule: 'is-not-x-it-is-y',
    // "is not framework-specific; it is ...", "isn't a preference here — it's ..."
    re: /\b(?:is|are|was|were)(?:\s+not|n['’]t)\b[^.!?]{0,70}?(?:—|&mdash;|;|,)\s*(?:it|they|this|that)(?:['’]s|['’]re|\s+is|\s+are)\b/giu,
  },
  {
    rule: 'filler-phrase',
    re: /\b(?:delve(?:s|d)?\s+into|tapestry|seamless(?:ly)?|game[- ]chang(?:er|ing)|cutting[- ]edge|it(?:['’]s| is) worth noting|here['’]s the (?:thing|catch|kicker)|the honest (?:answer|truth)|in today['’]s)\b/giu,
  },
];

// Replace every character of `s` except newlines with a space, so offsets and line numbers survive.
const blank = (s) => s.replaceAll(/[^\n]/g, ' ');

const maskMatches = (text, re) => text.replaceAll(re, blank);

// Blank every `<CodeBlock ... />` element of an Astro page (the docs site's code component, whose
// `code` attribute holds the code as a JavaScript expression). The element ends at the first `/>`
// outside braces, quotes and template literals, so a `/>` inside the code (a JSX or HTML tag) does
// not end it early.
function maskCodeBlocks(text) {
  const open = /<CodeBlock\b/g;
  let out = text;
  for (let match = open.exec(text); match !== null; match = open.exec(text)) {
    let depth = 0;
    let quote = null;
    let end = text.length;
    for (let i = match.index + match[0].length; i < text.length; i++) {
      const ch = text[i];
      if (quote !== null) {
        if (ch === '\\') i++;
        else if (ch === quote) quote = null;
      } else if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
      } else if (depth === 0 && ch === '/' && text[i + 1] === '>') {
        end = i + 2;
        break;
      }
    }
    out = out.slice(0, match.index) + blank(text.slice(match.index, end)) + out.slice(end);
    open.lastIndex = end;
  }
  return out;
}

// What a scan of a TypeScript source has to step over to know where a comment really starts: line
// and block comments, `'` and `"` strings, regex literals, and the backticks and braces that bound
// template literals. A string or regex literal ends on its own line, so a misread quote cannot hide
// a doc comment further down. A `/` that follows a name, `)`, `]` or a quote on the same line is a
// division, unless the name is a keyword such as `return`.
const TS_TOKEN =
  /\/\/.*|\/\*[\s\S]*?\*\/|'(?:\\[\s\S]|[^'\\\n])*'|"(?:\\[\s\S]|[^"\\\n])*"|(?:(?<![\w$)\]'"`][ \t]*)|(?<=\b(?:return|case|typeof|yield|await|throw)[ \t]*))\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/|[`{}]/g;

// The text of a template literal up to its closing backtick or its next `${`.
const TEMPLATE_CHUNK = /(?:\\[\s\S]|\$(?!\{)|[^`\\$])*(`|\$\{)?/y;

// The doc comments (`/** ... */`) of a TypeScript source, with the comment markers blanked and
// everything else blanked too: what a reader sees on an API page or in an editor hover. Line
// structure is kept.
function docCommentsOf(text) {
  let out = '';
  let end = 0;
  // One entry per `${` the scan is inside: the number of braces still open within it.
  const open = [];
  // The loop runs until `exec` fails, which leaves `lastIndex` at 0 for the next file.
  for (let m = TS_TOKEN.exec(text); m !== null; m = TS_TOKEN.exec(text)) {
    const [token] = m;
    if (token === '`' || (token === '}' && open.at(-1) === 0)) {
      if (token === '}') open.pop();
      TEMPLATE_CHUNK.lastIndex = TS_TOKEN.lastIndex;
      if (TEMPLATE_CHUNK.exec(text)?.[1] === '${') open.push(0);
      TS_TOKEN.lastIndex = TEMPLATE_CHUNK.lastIndex;
    } else if (token === '{' || token === '}') {
      if (open.length > 0) open[open.length - 1] += token === '{' ? 1 : -1;
    } else if (token.startsWith('/**') && token !== '/**/') {
      out += blank(text.slice(end, m.index));
      out += token
        .replace(/^\/\*\*/, '   ')
        .replace(/\*\/$/, '  ')
        .replaceAll(/^([ \t]*)\*(?!\/)/gm, '$1 ');
      end = m.index + token.length;
    }
  }
  return out + blank(text.slice(end));
}

// The prose of `text`: code, markup, front matter and comments are blanked, line structure is kept.
// A TypeScript source has only its doc comments left.
export function proseOf(path, text) {
  let out = path.endsWith('.ts') ? docCommentsOf(text) : text;
  // Front matter: Markdown `---` block, Astro component script fence `---`.
  out = out.replace(/^---\n[\s\S]*?\n---(?=\n|$)/, blank);
  if (path.endsWith('.astro')) {
    out = maskMatches(out, /<script\b[\s\S]*?<\/script(?:[\s/][^>]*)?>/gi);
    out = maskMatches(out, /<style\b[\s\S]*?<\/style(?:[\s/][^>]*)?>/gi);
    out = maskMatches(out, /<pre\b[\s\S]*?<\/pre(?:[\s/][^>]*)?>/gi);
    out = maskCodeBlocks(out);
  } else {
    // Fenced code blocks, line by line (an unclosed fence runs to the end of the file).
    /** @type {string | null} */
    let fence = null;
    out = out
      .split('\n')
      .map((line) => {
        const m = /^\s*(```+|~~~+)/.exec(line);
        if (fence === null) {
          if (m) {
            fence = m[1][0];
            return blank(line);
          }
          return line;
        }
        if (m && m[1][0] === fence) fence = null;
        return blank(line);
      })
      .join('\n');
    out = maskMatches(out, /`[^`\n]*`/g);
  }
  out = maskMatches(out, /<!--[\s\S]*?-->/g);
  out = maskMatches(out, /<\/?[A-Za-z][^>]*>/g);
  // Markdown link and image targets.
  out = maskMatches(out, /\]\([^)\n]*\)/g);
  return out;
}

const lineOf = (text, index) => {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++;
  return line;
};

const countWords = (prose) => {
  let n = 0;
  for (const token of prose.split(/\s+/)) if (/[\p{L}\p{N}]/u.test(token)) n++;
  return n;
};

// The em-dashes per 1,000 words, with `MIN_WORDS` as the floor for the denominator.
export const densityOf = (emDashes, words) => (emDashes * 1000) / Math.max(words, MIN_WORDS);

const ceilDensity = (d) => {
  const f = 10 ** DENSITY_DECIMALS;
  return Math.ceil(d * f - 1e-9) / f;
};

// Measure one file. `dashLines` lists the line of every em-dash, `hits` every pattern match. With
// `rules`, only the patterns of those rules are matched and em-dashes are not counted.
export function measure(path, text, rules) {
  const prose = proseOf(path, text);
  const dashLines = [];
  if (rules === undefined) {
    for (const m of prose.matchAll(EM_DASH)) dashLines.push(lineOf(prose, m.index));
  }
  const hits = [];
  const sourceLines = text.split('\n');
  for (const { rule, re, accept, showLine } of PATTERNS) {
    if (rules !== undefined && !rules.includes(rule)) continue;
    for (const m of prose.matchAll(re)) {
      if (accept !== undefined && !accept(m, text, path)) continue;
      const line = lineOf(prose, m.index);
      hits.push({
        rule,
        line,
        text: showLine ? sourceLines[line - 1].trim() : m[0].replaceAll(/\s+/g, ' '),
      });
    }
  }
  hits.sort((a, b) => a.line - b.line);
  const words = countWords(prose);
  return {
    path,
    words,
    emDashes: dashLines.length,
    per1000: densityOf(dashLines.length, words),
    dashLines,
    hits,
  };
}

// --- corpus ----------------------------------------------------------------------------------------

const readLines = (file) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));

// Pages under site/src/pages/ that a build generates from other docs (listed in site/.gitignore).
// They carry no prose of their own; the source document is in the corpus.
function generatedPages(root) {
  const ignore = join(root, 'site/.gitignore');
  if (!existsSync(ignore)) return new Set();
  return new Set(
    readLines(ignore)
      .map((l) => /^src\/pages\/([^/]+)$/.exec(l)?.[1])
      .filter((n) => n !== undefined)
  );
}

// The published prose, keyed by the path it has in the StateBloom repository, valued by the file to
// read. Two layouts give the same keys: the monorepo (`scripts/statebloom-export/` exists and names
// what is exported) and the exported repository (the paths are already the published ones).
// Package CHANGELOGs, generated files and examples are not prose this check owns.
export function corpusOf(root) {
  const files = new Map();
  const add = (key, abs) => {
    if (existsSync(abs)) files.set(key, abs);
  };
  const exportDir = join(root, 'scripts/statebloom-export');
  const monorepo = existsSync(join(exportDir, 'docs-export.txt'));

  const packageDirs = monorepo
    ? readLines(join(exportDir, 'allowlist.txt'))
        .map((l) => /^packages\/([^/]+)\/$/.exec(l)?.[1])
        .filter((n) => n !== undefined)
    : existsSync(join(root, 'packages'))
      ? readdirSync(join(root, 'packages'))
      : [];
  for (const name of packageDirs.toSorted()) {
    for (const file of ['README.md', 'DESIGN.md']) {
      add(`packages/${name}/${file}`, join(root, 'packages', name, file));
    }
  }

  // The hand-written part of each component page (site/scripts/gen-component-pages.mjs).
  const usage = join(root, 'site/usage');
  for (const name of listDir(usage).toSorted()) add(`site/usage/${name}`, join(usage, name));

  const pages = join(root, 'site/src/pages');
  if (existsSync(pages)) {
    const generated = generatedPages(root);
    for (const name of readdirSync(pages).toSorted()) {
      if (/\.(?:astro|md)$/.test(name) && !generated.has(name)) {
        add(`site/src/pages/${name}`, join(pages, name));
      }
    }
  }

  if (monorepo) {
    for (const line of readLines(join(exportDir, 'docs-export.txt'))) {
      const m = /^(\S+)\s*=>\s*(\S+)$/.exec(line);
      if (m) add(m[2], join(root, m[1]));
    }
    for (const file of ['README.md', 'CONTRIBUTING.md', 'site/README.md']) {
      add(file, join(exportDir, 'root', file));
    }
  } else {
    for (const dir of ['guides', 'adrs']) {
      if (!existsSync(join(root, dir))) continue;
      for (const name of readdirSync(join(root, dir)).toSorted()) {
        if (name.endsWith('.md')) add(`${dir}/${name}`, join(root, dir, name));
      }
    }
    for (const file of ['README.md', 'CONTRIBUTING.md', 'site/README.md']) {
      add(file, join(root, file));
    }
  }
  return new Map([...files].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

// --- contrast-only corpus --------------------------------------------------------------------------

const SITE_PROSE_MODULES = ['glossary.mjs', 'how-do-i.mjs', 'intro.mjs', 'agent-prompt.mjs'];

const listDir = (dir) => (existsSync(dir) ? readdirSync(dir).toSorted() : []);

// The TypeScript sources under `dir` whose doc comments are published, as paths relative to `dir`:
// not tests, not declaration files, not fixtures.
function sourcesOf(dir) {
  const found = [];
  const walk = (rel) => {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true }).toSorted((a, b) =>
      a.name < b.name ? -1 : 1
    )) {
      const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('__')) walk(next);
      } else if (/\.ts$/.test(entry.name) && !/\.(?:test|spec|d)\.ts$/.test(entry.name)) {
        found.push(next);
      }
    }
  };
  if (existsSync(dir)) walk('');
  return found;
}

// What a package user or a docs reader sees outside `corpusOf`: the agent guide and skills the
// packages ship, the scaffold's own pages, llms.txt, the site modules whose strings are published
// text (the glossary, the How-do-I rows, the intro sentence, the agent starter prompt) and the doc
// comments of the package sources (API pages and editor hovers). Only the `x-not-y` rule is applied
// to these (`CONTRAST_RULES`); em-dash density and the other patterns are not measured for them.
export const CONTRAST_RULES = ['x-not-y'];

export function contrastCorpusOf(root) {
  const files = new Map();
  const add = (key, abs) => {
    if (existsSync(abs)) files.set(key, abs);
  };
  const packagesDir = join(root, 'packages');
  for (const name of listDir(packagesDir)) {
    const pkg = join(packagesDir, name);
    add(`packages/${name}/AGENT_GUIDE.md`, join(pkg, 'AGENT_GUIDE.md'));
    for (const skillRoot of ['skills', 'template/.agents/skills']) {
      for (const skill of listDir(join(pkg, skillRoot))) {
        add(
          `packages/${name}/${skillRoot}/${skill}/SKILL.md`,
          join(pkg, skillRoot, skill, 'SKILL.md')
        );
      }
    }
    if (name === 'create-statebloom') {
      for (const file of ['README.md', 'AGENTS.md']) {
        add(`packages/${name}/template/${file}`, join(pkg, 'template', file));
      }
    }
    for (const rel of sourcesOf(join(pkg, 'src'))) {
      add(`packages/${name}/src/${rel}`, join(pkg, 'src', rel));
    }
  }
  add('site/public/llms.txt', join(root, 'site/public/llms.txt'));
  for (const name of SITE_PROSE_MODULES) {
    add(`site/scripts/lib/${name}`, join(root, 'site/scripts/lib', name));
  }
  return new Map([...files].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** @param {(abs: string, key: string) => string} [read] reads a corpus file, given its path and published key */
export function measureCorpus(root, read = (abs, _key) => readFileSync(abs, 'utf8')) {
  return [...corpusOf(root)].map(([key, abs]) => measure(key, read(abs, key)));
}

// --- baseline --------------------------------------------------------------------------------------

export const ceilingOf = (m) => ({
  emDashes: m.emDashes,
  per1000: ceilDensity(m.per1000),
  patterns: m.hits.filter((hit) => hit.rule !== 'x-not-y').length,
});

export const baselineFrom = (measurements) => ({
  files: Object.fromEntries(measurements.map((m) => [m.path, ceilingOf(m)])),
});

// A baseline that only ever gets lower: every entry keeps the smaller of its ceiling and the file's
// current measurement, an entry whose file is gone is dropped, and a file that has no entry is not
// added. A measurement above a ceiling never raises it.
export function lowerBaseline(baseline, measurements) {
  const byPath = new Map(measurements.map((m) => [m.path, m]));
  const files = {};
  for (const [path, ceiling] of Object.entries(baseline.files)) {
    const m = byPath.get(path);
    if (m === undefined) continue;
    const now = ceilingOf(m);
    files[path] = {
      emDashes: Math.min(ceiling.emDashes, now.emDashes),
      per1000: Math.min(ceiling.per1000, now.per1000),
      patterns: Math.min(ceiling.patterns, now.patterns),
    };
  }
  return { files };
}

// The violations of `measurements` against `baseline`. A listed file is worse than its ceiling when
// it has more pattern hits, or more em-dashes AND a higher density (so growing a file in proportion,
// or trimming words around the same dashes, is not worse by itself).
export function evaluate(measurements, baseline) {
  const violations = [];
  const seen = new Set();
  for (const m of measurements) {
    seen.add(m.path);
    const contrasts = m.hits.filter((hit) => hit.rule === 'x-not-y');
    if (contrasts.length > 0) {
      violations.push({
        path: m.path,
        kind: 'pattern',
        message: `${contrasts.length} x-not-y hit(s), ceiling 0`,
        hits: contrasts,
      });
    }
    const patterns = m.hits.length - contrasts.length;
    const ceiling = baseline.files[m.path];
    if (ceiling === undefined) {
      if (m.per1000 > NEW_FILE_MAX_PER_1000 + 1e-9) {
        violations.push({
          path: m.path,
          kind: 'em-dash-density',
          message: `new file: ${describeDensity(m)}, over the limit of ${NEW_FILE_MAX_PER_1000.toFixed(1)}`,
          lines: m.dashLines,
        });
      }
    } else {
      if (m.emDashes > ceiling.emDashes && m.per1000 > ceiling.per1000 + 1e-9) {
        violations.push({
          path: m.path,
          kind: 'em-dash-density',
          message: `${describeDensity(m)}, ceiling ${ceiling.emDashes} em-dashes at ${ceiling.per1000.toFixed(2)} per 1,000 words`,
          lines: m.dashLines,
        });
      }
    }
    const limit = ceiling?.patterns ?? 0;
    if (patterns > limit) {
      violations.push({
        path: m.path,
        kind: 'pattern',
        message: `${patterns} pattern hit(s), ceiling ${limit}`,
        hits: m.hits.filter((hit) => hit.rule !== 'x-not-y'),
      });
    }
  }
  for (const path of Object.keys(baseline.files)) {
    if (!seen.has(path)) {
      violations.push({
        path,
        kind: 'stale-baseline',
        message: 'baseline entry for a file that is not in the corpus; run --update-baseline',
      });
    }
  }
  return violations;
}

function describeDensity(m) {
  return `${m.emDashes} em-dashes in ${m.words} words (${m.per1000.toFixed(2)} per 1,000 words)`;
}

// --- reporting -------------------------------------------------------------------------------------

const clip = (s) => (s.length > 100 ? `${s.slice(0, 99)}…` : s);

// `file:line: [rule] text` lines for one measurement; every em-dash line, then every pattern hit.
export function findingLines(m, text, { dashes = true, hits = true } = {}) {
  const lines = text.split('\n');
  const out = [];
  if (dashes) {
    for (const n of new Set(m.dashLines)) {
      out.push(`${m.path}:${n}: [em-dash] ${clip(lines[n - 1]?.trim() ?? '')}`);
    }
  }
  if (hits) {
    for (const h of m.hits) out.push(`${m.path}:${h.line}: [${h.rule}] ${clip(h.text)}`);
  }
  return out;
}
