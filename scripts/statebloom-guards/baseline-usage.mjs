#!/usr/bin/env node
// scripts/statebloom-guards/baseline-usage.mjs — every web feature that shipping code uses is Baseline
// `widely`, or is one that adrs/0011-baseline-support-floor.md allows. A feature's status is read from
// the pinned `web-features` package, never from memory, and no network is used.
//
// Usage: node scripts/statebloom-guards/baseline-usage.mjs [--root <dir>] [--data <file>] [--today YYYY-MM-DD]
//   (pnpm run check:baseline-usage)
//   --root    the tree to scan (default: the repository root)
//   --data    a `web-features` data.json (default: the installed one)
//   --today   the date `newly` becomes `widely` against (default: today, UTC)
// Exit: 0 clean; 1 a violation; 2 the guard could not run (bad usage, no source files found).
//
// Reads the shipping sources of every package (not tests), the scaffold's sources and pages, the
// compiled `styles.css` and the theme files. A use is found by
//   - TypeScript, by the type of what is used: a global, a member (a DOM mixin's member is looked up on
//     the interfaces that include it), an event name given to `addEventListener` or written `@name` in a
//     template, an attribute name given to `setAttribute`, a tag given to `createElement`;
//   - CSS, in stylesheets and in string literals that hold a rule: properties, keyword values,
//     selectors, at-rules, media features, functions and units;
//   - templates and HTML pages, by the names of elements and attributes;
//   - baseline-watch.tsv, for what the three above cannot see, by text.
// A feature that is not `widely` needs a row in baseline-fallback-expiries.tsv (only for `newly`) or in
// baseline-exceptions.tsv. A row or watch entry that matches no use fails, so none outlives its code.
// The status is the feature's, as ADR-0011 speaks of features. One case goes by the compatibility key:
// a `limited` feature whose key is `widely` (`cursor` is `limited` for one old keyword) is not what
// the code uses.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript/ast';
import { API } from 'typescript/sync';
import { blankComments } from '../lib/blank-js-comments.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { addMonths, isRealDate, WIDELY_MONTHS } from './baseline-expiries.mjs';
import {
  isTestFile,
  lineOf,
  listFiles,
  parseOptions,
  rootFrom,
  runGuard,
  UsageError,
} from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const LEDGER = 'scripts/statebloom-guards/baseline-fallback-expiries.tsv';
export const WATCH = 'scripts/statebloom-guards/baseline-watch.tsv';
export const EXCEPTIONS = 'scripts/statebloom-guards/baseline-exceptions.tsv';

const SCAFFOLDS = [
  'packages/create-statebloom/template',
  'packages/create-statebloom/template-app',
];
const STYLESHEETS = [
  'packages/ui/styles.css',
  'packages/ui/tokens.css',
  'packages/ui/variants.css',
  'packages/ui/layout.css',
  'packages/ui/pre-upgrade.css',
  'packages/view/pre-upgrade.css',
];
const NOT_SHIPPED =
  /\.test\.support\.ts$|(?:^|\/)(?:test|__fixtures__|vendor)\/|\/test-setup\.ts$|\.d\.ts$/;

/** The DOM's mixins, which the compatibility data lists on the interfaces that include them. */
const MIXINS = {
  AnimationFrameProvider: ['Window'],
  ARIAMixin: ['Element', 'ElementInternals'],
  Body: ['Request', 'Response'],
  ChildNode: ['Element', 'CharacterData', 'DocumentType'],
  DocumentOrShadowRoot: ['Document', 'ShadowRoot'],
  ElementContentEditable: ['HTMLElement'],
  ElementCSSInlineStyle: ['HTMLElement', 'SVGElement'],
  GlobalEventHandlers: ['HTMLElement', 'Element', 'Document', 'Window'],
  HTMLOrSVGElement: ['HTMLElement', 'SVGElement'],
  LinkStyle: ['HTMLLinkElement', 'HTMLStyleElement'],
  NonDocumentTypeChildNode: ['Element', 'CharacterData'],
  ParentNode: ['Element', 'Document', 'DocumentFragment'],
  PopoverInvokerElement: ['HTMLButtonElement', 'HTMLInputElement'],
  Slottable: ['Element', 'Text'],
  WindowEventHandlers: ['Window'],
  WindowOrWorkerGlobalScope: ['Window', 'WorkerGlobalScope'],
};
const interfacesOf = (name) =>
  MIXINS[name] ?? (/^Navigator[A-Z]/.test(name) ? ['Navigator'] : [name]);

/** `web-features` data: compatibility key => feature id, and each feature's status. */
export function loadData(file) {
  const path = file ?? createRequire(import.meta.url).resolve('web-features/data.json');
  const { features } = JSON.parse(readFileSync(path, 'utf8'));
  const keys = new Map();
  const functions = new Map();
  for (const [id, feature] of Object.entries(features)) {
    for (const key of feature.compat_features ?? []) {
      if (!keys.has(key)) keys.set(key, id);
      const parts = key.split('.');
      // `css.types.color.oklch`, `css.types.image.gradient.conic-gradient`, `css.types.min`: the
      // function is the last segment.
      if (parts[0] === 'css' && parts[1] === 'types' && !functions.has(parts.at(-1))) {
        functions.set(parts.at(-1), key);
      }
    }
  }
  return { features, keys, functions };
}

/** What a feature is on `today`: `'widely'`, `'newly'` or `'limited'`. */
function tierOf(feature, today) {
  const { baseline, baseline_low_date: low } = feature.status;
  if (baseline === 'high') return 'widely';
  if (baseline !== 'low') return 'limited';
  return addMonths(low.replace(/^≤/, ''), WIDELY_MONTHS) < today ? 'widely' : 'newly';
}

/** The non-comment rows of a tab-separated file with `width` fields, as `{ fields, line }`. */
function readRows(root, rel, width, failures) {
  const path = join(root, rel);
  if (!existsSync(path)) return [];
  const rows = [];
  readFileSync(path, 'utf8')
    .split('\n')
    .forEach((raw, index) => {
      const text = raw.replace(/\r$/, '');
      if (text === '' || text.startsWith('#')) return;
      const fields = text.split('\t');
      if (fields.length !== width || fields.some((field) => field === '')) {
        failures.push(`${rel}:${index + 1}: expected ${width} tab-separated fields.`);
      } else rows.push({ fields, line: index + 1 });
    });
  return rows;
}

// ---- CSS ----

const VIEWPORT_UNITS = { d: 'dynamic', s: 'small', l: 'large' };

function unitKey(unit) {
  const viewport = /^([dsl])v(?:h|w|i|b|min|max)$/.exec(unit);
  if (viewport) return `css.types.length.viewport_percentage_units_${VIEWPORT_UNITS[viewport[1]]}`;
  if (/^cq(?:h|w|i|b|min|max)$/.test(unit)) {
    return 'css.types.length.container_query_length_units';
  }
  return `css.types.length.${unit}`;
}

/** Calls `record(key, offset)` for every compatibility key a stylesheet or a rule list names. */
function scanCss(source, data, record) {
  // Comments, strings and `url()` are blanked, with line breaks and offsets kept.
  const css = source.replaceAll(
    /\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|url\([^)]*\)/g,
    (text) => text.replaceAll(/[^\n]/g, ' ')
  );
  const known = (key, offset) => {
    if (data.keys.has(key)) record(key, offset);
  };
  const value = (text, offset) => {
    for (const m of text.matchAll(/(?<![\w-])([a-z][a-z-]*)\(/g)) {
      const key = data.functions.get(m[1]);
      if (key) record(key, offset + m.index);
    }
    for (const m of text.matchAll(/(?<![\w.#-])\d*\.?\d+([a-z]+)(?![\w-])/g)) {
      known(unitKey(m[1]), offset + m.index);
    }
  };
  for (const m of css.matchAll(/([^{};]*)([{};]|$)/g)) {
    const text = m[1];
    const start = m.index + text.length - text.trimStart().length;
    const body = text.trim();
    if (body === '') continue;
    const atRule = /^@([a-z-]+)/.exec(body);
    if (atRule) {
      const name = atRule[1];
      known(`css.at-rules.${name}`, start);
      // `@supports` asks about a feature; the use is what stands inside the block.
      if (name === 'supports') continue;
      for (const f of body.matchAll(/\(\s*(?:min-|max-)?([a-z-]+)\s*[:<>=)]/g)) {
        known(`css.at-rules.media.${f[1]}`, start + f.index);
      }
      if (name === 'container' && /\bstyle\(/.test(body)) {
        known('css.at-rules.container.style_queries_for_custom_properties', start);
      }
      value(body, start);
    } else if (m[2] === '{') {
      // Escaped characters and class and id names are the author's, not the platform's.
      const selector = text
        .replaceAll(/\\./g, '__')
        .replaceAll(/[.#][\w-]+|\[[^\]]*\]/g, (x) => ' '.repeat(x.length));
      for (const s of selector.matchAll(/(::?)([a-z-]+)/g)) {
        known(`css.selectors.${s[2]}`, m.index + s.index);
      }
    } else {
      const declaration = /^([a-z-]+)\s*:\s*/.exec(body);
      if (!declaration) continue;
      const [matched, property] = declaration;
      known(`css.properties.${property}`, start);
      const rest = body.slice(matched.length);
      for (const word of rest.matchAll(/(?<![\w$(-])[a-z][a-z-]*(?![\w(-])/g)) {
        known(`css.properties.${property}.${word[0]}`, start + matched.length + word.index);
      }
      value(rest, start + matched.length);
    }
  }
}

// ---- Markup ----

/** Calls `record(key, offset)` for every element and attribute a template or a page writes. */
function scanMarkup(markup, data, record) {
  const known = (key, offset) => {
    if (!data.keys.has(key)) return false;
    record(key, offset);
    return true;
  };
  const tags =
    /<([a-zA-Z][\w-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*\/?>/g;
  for (const tag of markup.matchAll(tags)) {
    const element = tag[1].toLowerCase();
    const custom = element.includes('-');
    if (!custom) known(`html.elements.${element}`, tag.index);
    const from = tag.index + 1 + tag[1].length;
    for (const a of tag[2].matchAll(
      /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g
    )) {
      const offset = from + a.index;
      const written = a[1];
      const values = (a[2] ?? a[3] ?? a[4] ?? '').trim();
      if (written.startsWith('.')) continue;
      if (written.startsWith('@')) {
        for (const owner of ['Element', 'HTMLElement', 'Document', 'Window']) {
          if (known(`api.${owner}.${written.slice(1).split('.')[0]}_event`, offset)) break;
        }
        continue;
      }
      const name = written.replace(/^\?/, '').toLowerCase();
      for (const base of custom
        ? [`html.global_attributes.${name}`]
        : [`html.global_attributes.${name}`, `html.elements.${element}.${name}`]) {
        known(base, offset);
        if (values) known(`${base}.${values}`, offset);
      }
      if (element === 'input' && name === 'type')
        known(`html.elements.input.type_${values}`, offset);
    }
    if (element === 'style') {
      const end = markup.indexOf('</style', tag.index);
      if (end !== -1) {
        const offset = tag.index + tag[0].length;
        scanCss(markup.slice(offset, end), data, (key, at) => record(key, offset + at));
      }
    }
  }
}

// ---- TypeScript ----

const RULE_IN_STRING = /\{\s*(?:--)?[a-z-]+\s*:[^{}]*\}/;
const SELECTOR_CALLS = new Set(['closest', 'matches', 'querySelector', 'querySelectorAll']);
const EVENT_CALLS = new Set(['addEventListener', 'removeEventListener']);
const ATTRIBUTE_CALLS = new Set(['setAttribute', 'toggleAttribute']);

/** The template literal's own text, with each `${…}` blanked to the same length. */
function templateText(template, sf) {
  const start = template.getStart(sf);
  let text = sf.text.slice(start, template.getEnd());
  if (ts.isTemplateExpression(template)) {
    for (const { expression } of template.templateSpans) {
      const from = expression.pos - start;
      const to = expression.end - start;
      text = text.slice(0, from) + text.slice(from, to).replaceAll(/[^\n]/g, '_') + text.slice(to);
    }
  }
  return { start, text };
}

function scanModule(sf, checker, data, record) {
  const names = [];
  const literalCalls = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isTaggedTemplateExpression(node) && /^(?:html|svg)$/.test(node.tag.getText(sf))) {
      const { start, text } = templateText(node.template, sf);
      scanMarkup(text, data, (key, at) => record(key, start + at));
    } else if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateExpression(node)
    ) {
      const { start, text } = templateText(node, sf);
      if (RULE_IN_STRING.test(text)) {
        scanCss(text.slice(1, -1), data, (key, at) => record(key, start + 1 + at));
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const [first] = node.arguments;
      if (ts.isPropertyAccessExpression(callee) && first && ts.isStringLiteral(first)) {
        literalCalls.push({ method: callee.name.text, receiver: callee.expression, first });
      }
    }
    if (ts.isIdentifier(node)) names.push(node);
    node.forEachChild(visit);
  };
  sf.forEachChild(visit);

  const symbols = checker.getSymbolAtLocation(names);
  symbols.forEach((symbol, index) => {
    const node = names[index];
    const declaration = symbol?.declarations?.[0];
    const lib = /\/lib\.([\w.]*)d\.ts$/i.exec(String(declaration?.path ?? ''))?.[1];
    if (lib === undefined) return;
    const { name } = symbol;
    const parent = symbol.getParent()?.name;
    const candidates = [];
    const access = node.parent;
    const receiver =
      ts.isPropertyAccessExpression(access) && access.name === node ? access.expression : undefined;
    if (/^(?:es|decorators)/.test(lib)) {
      if (parent && !parent.startsWith('__')) {
        const owner = parent.replace(/Constructor$/, '');
        candidates.push(
          `javascript.builtins.${owner}.${name}`,
          `javascript.builtins.Intl.${owner}.${name}`
        );
      } else candidates.push(`javascript.builtins.${name}`, `javascript.builtins.Intl.${name}`);
    } else {
      const owners = parent && !parent.startsWith('__') ? interfacesOf(parent) : [];
      for (const owner of owners) {
        candidates.push(`api.${owner}.${name}`, `api.${owner}.${name}_static`);
        if (name.startsWith('on')) candidates.push(`api.${owner}.${name.slice(2)}_event`);
        if (/^CSSStyle(?:Declaration|Properties)$/.test(owner)) {
          candidates.push(
            `css.properties.${name.replaceAll(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`
          );
        }
      }
      if (owners.length === 0) {
        // A static member of a global (`AbortSignal.timeout`) is declared in an anonymous type.
        if (receiver && ts.isIdentifier(receiver)) {
          candidates.push(`api.${receiver.text}.${name}_static`, `api.${receiver.text}.${name}`);
        }
        candidates.push(`api.${name}`, `api.Window.${name}`);
      }
    }
    const key = candidates.find((candidate) => data.keys.has(candidate));
    if (key) record(key, node.getStart(sf));
  });

  for (const { method, receiver, first } of literalCalls) {
    const at = first.getStart(sf);
    const text = first.text;
    if (EVENT_CALLS.has(method)) {
      const type = checker.getTypeAtLocation(receiver)?.getSymbol()?.name;
      const owners = [...(type ? interfacesOf(type) : []), 'Element', 'HTMLElement'];
      owners.push('Document', 'Window');
      const owner = owners.find((o) => data.keys.has(`api.${o}.${text}_event`));
      if (owner) record(`api.${owner}.${text}_event`, at);
    } else if (ATTRIBUTE_CALLS.has(method)) {
      if (data.keys.has(`html.global_attributes.${text}`)) {
        record(`html.global_attributes.${text}`, at);
      }
    } else if (method === 'createElement') {
      if (data.keys.has(`html.elements.${text}`)) record(`html.elements.${text}`, at);
    } else if (SELECTOR_CALLS.has(method)) {
      scanCss(`${text}{}`, data, (key, offset) => record(key, at + 1 + offset));
    }
  }
}

// ---- The guard ----

function sourceFiles(root) {
  return listFiles(root, ['packages'], (rel) => {
    const [, , dir] = rel.split('/');
    const scaffold = SCAFFOLDS.some((path) => rel.startsWith(`${path}/`));
    if (NOT_SHIPPED.test(rel) || isTestFile(rel)) return false;
    if (scaffold) return /\.(?:ts|css|html)$/.test(rel);
    if (dir === 'src') return /\.(?:ts|css)$/.test(rel);
    return STYLESHEETS.includes(rel) || rel.startsWith('packages/ui/themes/');
  });
}

/** Every use in the tree: `{ feature, key, rel, line }`, and the text of each file without comments. */
function collectUses(root, files, data) {
  const uses = [];
  const texts = new Map();
  const recorder = (rel, source) => (key, offset) =>
    uses.push({ feature: data.keys.get(key), key, rel, line: lineOf(source, offset) });

  const modules = [];
  for (const rel of files) {
    const source = readFileSync(join(root, rel), 'utf8');
    if (rel.endsWith('.ts')) {
      texts.set(rel, blankComments(source));
      modules.push({ rel, source });
    } else if (rel.endsWith('.css')) {
      texts.set(
        rel,
        source.replaceAll(/\/\*[\s\S]*?\*\//g, (c) => c.replaceAll(/[^\n]/g, ' '))
      );
      scanCss(source, data, recorder(rel, source));
    } else {
      const page = source.replaceAll(/<!--[\s\S]*?-->/g, (c) => c.replaceAll(/[^\n]/g, ' '));
      texts.set(rel, page);
      scanMarkup(page, data, recorder(rel, page));
    }
  }

  if (modules.length > 0) {
    // The templates guard's settings resolve the workspace packages to their sources, so nothing has
    // to be built and no type turns into `any` for want of a `dist/`.
    const dir = join(root, '.cache/baseline-usage');
    mkdirSync(dir, { recursive: true });
    const config = join(dir, 'tsconfig.json');
    writeFileSync(
      config,
      JSON.stringify({
        extends: relative(dir, join(HERE, 'templates/tsconfig.json')),
        // The store's worker code is typed by the worker's library.
        compilerOptions: { lib: ['ESNext', 'DOM', 'DOM.Iterable', 'WebWorker'], types: [] },
        exclude: [],
        files: modules.map(({ rel }) => join(root, rel)),
        include: [],
      })
    );
    const api = new API({ cwd: root });
    try {
      const [project] = api.createSnapshot({ openProjects: [config] }).getProjects();
      for (const { rel, source } of modules) {
        const sf = project.program.getSourceFile(join(root, rel));
        if (!sf) throw new Error(`${rel} is not part of the program`);
        scanModule(sf, project.checker, data, recorder(rel, source));
      }
    } finally {
      api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return { uses, texts };
}

function main(argv) {
  const options = parseOptions(argv, ['root', 'data', 'today']);
  const root = rootFrom(options);
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  if (!isRealDate(today)) throw new UsageError(`--today '${today}' is not a YYYY-MM-DD date`);
  const data = loadData(options.data);
  const files = sourceFiles(root);
  if (files.length === 0) {
    console.error('baseline-usage: no source files under packages/; refusing to report green.');
    return 2;
  }
  const failures = [];
  const ledger = readRows(root, LEDGER, 5, failures);
  const watch = readRows(root, WATCH, 3, failures);
  const exceptions = readRows(root, EXCEPTIONS, 4, failures);
  const { uses, texts } = collectUses(root, files, data);

  /** A row that names no feature, or one that needs no row any more. Returns whether it is usable. */
  const usable = (rel, line, id) => {
    const feature = data.features[id];
    if (feature?.kind !== 'feature') {
      failures.push(`${rel}:${line}: '${id}' is not a feature of web-features.`);
      return false;
    }
    if (tierOf(feature, today) === 'widely' && rel !== LEDGER) {
      failures.push(`${rel}:${line}: '${id}' is Baseline \`widely\`; delete the entry.`);
    }
    return true;
  };

  for (const {
    fields: [id, text],
    line,
  } of watch) {
    if (!usable(WATCH, line, id)) continue;
    let found = false;
    for (const [rel, source] of texts) {
      for (let at = source.indexOf(text); at !== -1; at = source.indexOf(text, at + 1)) {
        uses.push({ feature: id, key: `watched text '${text}'`, rel, line: lineOf(source, at) });
        found = true;
      }
    }
    if (!found)
      failures.push(`${WATCH}:${line}: '${text}' is in no source file; delete the entry.`);
  }

  const used = new Set(uses.map(({ feature }) => feature));
  for (const {
    fields: [id],
    line,
  } of ledger) {
    if (usable(LEDGER, line, id) && !used.has(id)) {
      failures.push(`${LEDGER}:${line}: nothing uses '${id}'; delete the row and its fallback.`);
    }
  }
  for (const {
    fields: [id, kind, where],
    line,
  } of exceptions) {
    if (!usable(EXCEPTIONS, line, id)) continue;
    if (kind !== 'ignored-css' && kind !== 'named') {
      failures.push(`${EXCEPTIONS}:${line}: the class is 'ignored-css' or 'named', not '${kind}'.`);
    }
    for (const rel of where.split('|')) {
      const here = uses.some((u) => u.feature === id && u.rel === rel);
      if (!here) failures.push(`${EXCEPTIONS}:${line}: ${rel} does not use '${id}'; delete it.`);
    }
  }

  const ledgered = new Set(ledger.map(({ fields }) => fields[0]));
  const excepted = (u) =>
    exceptions.some(
      ({ fields: [id, kind, where] }) =>
        id === u.feature &&
        where.split('|').includes(u.rel) &&
        // The class is for CSS that a browser ignores; a missing API or element is not ignored.
        (kind === 'named' || u.key.startsWith('css.'))
    );
  const reported = new Set();
  const counted = new Set();
  for (const u of uses.sort((a, b) => a.rel.localeCompare(b.rel) || a.line - b.line)) {
    const feature = data.features[u.feature];
    if (feature?.kind !== 'feature') continue;
    const tier = tierOf(feature, today);
    if (tier === 'widely') continue;
    if (tier === 'limited' && feature.status.by_compat_key?.[u.key]?.baseline === 'high') continue;
    counted.add(u.feature);
    if ((tier === 'newly' && ledgered.has(u.feature)) || excepted(u)) continue;
    const once = `${u.feature} ${u.rel}:${u.line}`;
    if (reported.has(once)) continue;
    reported.add(once);
    const since = tier === 'newly' ? ` since ${feature.status.baseline_low_date}` : '';
    failures.push(`${u.rel}:${u.line}: '${u.feature}' is Baseline \`${tier}\`${since} (${u.key}).`);
  }

  if (failures.length > 0) {
    for (const failure of failures) console.log(`FAIL ${failure}`);
    console.log(`FAIL baseline-usage: ${failures.length} finding(s).`);
    console.log(
      'Remove the use, or for `newly` add a fallback and its row in baseline-fallback-expiries.tsv;'
    );
    console.log('for the other cases see adrs/0011-baseline-support-floor.md.');
    return 1;
  }
  console.log(
    `OK baseline-usage: ${files.length} file(s); ${counted.size} feature(s) short of \`widely\`, each allowed.`
  );
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('baseline-usage', () => main(process.argv.slice(2)));
