// `statebloom-templates`: checks the html`` templates of a project, which `tsc` does not look into.
//
// It copies the project's own files to a temporary directory, rewrites each template binding there as a
// typed call (rewrite.mjs), runs the project's own `tsc` on the copy, and reports what `tsc` says about
// the bindings at their place in the original. The types are `TemplateChecks` in
// `@statebloom/view/element`. Nothing here knows a type, an element or an attribute.
//
// Only command lines are used: `tsc --showConfig`, `--listFilesOnly` and a plain check, and `ast-grep`
// to find the templates. So the check does not depend on a compiler API, and runs under TypeScript 6, 7
// and later. The reasons, and what was rejected: README.md, "Template check".
//
// `tsc` finds everything but one mistake: a tag used in a file that does not import the module declaring
// it. `HTMLElementTagNameMap` is global, so the imports are followed here.
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, parse, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { rewriteTemplates } from './rewrite.mjs';

/** A comment with this text on the line above a finding, or above its template, keeps the line. */
const IGNORE = 'statebloom-templates-ignore';
const ENTRY = 'statebloom-templates.check.ts';
const ENTRY_SOURCE = `import type { TemplateChecks } from '@statebloom/view/element';
declare global {
  const __statebloomTemplate: TemplateChecks;
}
export const planted: string = 0;
`;
// The last line is wrong on purpose. `tsc` reports no type error at all while a file has a syntax
// error, and without this one that would look like a pass.
const PLANTED_LINE = 5;
const CONFIG = 'statebloom-templates.tsconfig.json';
// The settings of a build are turned off; `null` takes away what the project's own file sets.
const CHECK_OPTIONS = {
  composite: false,
  declaration: false,
  declarationDir: null,
  declarationMap: false,
  emitDeclarationOnly: false,
  incremental: false,
  isolatedDeclarations: false,
  noEmit: true,
  outDir: null,
  outFile: null,
  plugins: null,
  rootDir: null,
  skipLibCheck: true,
  tsBuildInfoFile: null,
};

// An import or re-export whose names all carry `type`, without a default or a namespace beside them.
// TypeScript erases it unless the project sets `verbatimModuleSyntax`. In `type as x`, `type` is the
// name itself.
const SPECIFIERS = 'any: [{ kind: import_specifier }, { kind: export_specifier }]';
const VALUE_NAME = String.raw`{ all: [{ any: [{ kind: import_specifier }, { kind: export_specifier }] }, { any: [{ not: { regex: "^type\\s" } }, { regex: "^type\\s+as\\s+[\\w$]+$" }] }] }`;
const TYPES_ONLY = `{ has: { stopBy: end, ${SPECIFIERS} }, not: { has: { stopBy: end, any: [${VALUE_NAME}, { kind: namespace_import }, { kind: identifier, inside: { kind: import_clause } }] } } }`;
const IMPORTS = String.raw`{ any: [{ kind: import_statement }, { kind: export_statement, has: { field: source, kind: string } }], not: { regex: "^(?:import|export)\\s+type\\b" } }`;

// Each rule only finds; `ast-grep` ships the parser.
const RULES = [
  ['template', 'kind: call_expression, has: { field: function, regex: "^html$" }'],
  ['svg', 'kind: call_expression, has: { field: function, regex: "^(?:svg|mathml)$" }'],
  ['string', 'kind: template_string'],
  ['value', 'kind: template_substitution'],
  [
    'live',
    'kind: identifier, regex: "^live$", inside: { kind: call_expression, field: function, inside: { kind: template_substitution } }',
  ],
  ['import', `all: [${IMPORTS}, { not: ${TYPES_ONLY} }]`],
  ['type-names-import', `all: [${IMPORTS}, ${TYPES_ONLY}]`],
  ['dynamic', 'kind: call_expression, has: { field: function, kind: import }'],
  [
    'declared',
    'kind: property_signature, inside: { kind: interface_body, inside: { kind: interface_declaration, has: { field: name, regex: "^HTMLElementTagNameMap$" } } }',
  ],
]
  .map(([id, rule]) => `id: ${id}\nlanguage: TypeScript\nrule: { ${rule} }`)
  .join('\n---\n');

/** The check could not run, which is not a pass. */
export class TemplateCheckError extends Error {}

/** The command that runs `name` of `packageName`, installed at `from` or above it. */
function findTool(from, packageName, name) {
  for (let dir = from; ; dir = dirname(dir)) {
    const manifest = join(dir, 'node_modules', packageName, 'package.json');
    if (existsSync(manifest)) {
      const { bin } = JSON.parse(readFileSync(manifest, 'utf8'));
      const file = join(dirname(realpathSync(manifest)), typeof bin === 'string' ? bin : bin[name]);
      if (process.platform === 'win32' && existsSync(`${file}.exe`)) return [`${file}.exe`];
      // `@ast-grep/cli` puts its native binary in the place of the script.
      return readFileSync(file).subarray(0, 2).toString() === '#!'
        ? [process.execPath, file]
        : [file];
    }
    if (dirname(dir) === dir) {
      throw new TemplateCheckError(
        `${packageName} is not installed (npm install -D ${packageName}).`
      );
    }
  }
}

function run([command, ...first], args, cwd) {
  const result = spawnSync(command, [...first, ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  });
  if (result.error !== undefined) throw new TemplateCheckError(result.error.message);
  if (result.signal !== null) throw new TemplateCheckError(`${command} ended by ${result.signal}.`);
  return result;
}

/** Turns the UTF-8 offsets `ast-grep` counts in into string offsets. */
function offsetsOf(source) {
  if (Buffer.byteLength(source) === source.length) return (offset) => offset;
  const offsets = new Map();
  let bytes = 0;
  let index = 0;
  for (const character of source) {
    offsets.set(bytes, index);
    bytes += Buffer.byteLength(character);
    index += character.length;
  }
  offsets.set(bytes, index);
  return (offset) => offsets.get(offset);
}

// Where `tsc` ends a line. Its line numbers are mapped back by these, and a finding is printed with
// them.
const LINE_END = /\r\n|[\n\r\u2028\u2029]/g;

function lineStartsOf(text) {
  return [0, ...Array.from(text.matchAll(LINE_END), ({ 0: end, index }) => index + end.length)];
}

function positionOf(starts, offset) {
  let line = starts.length;
  while (starts[line - 1] > offset) line--;
  return { line, column: offset - starts[line - 1] + 1 };
}

/** What `ast-grep` finds in `files`, by file: `{ kind, start, end, text }`, sorted. */
function scan(astGrep, files, sources, cwd) {
  const found = new Map(files.map((file) => [file, []]));
  // A command line has a length limit.
  for (let from = 0; from < files.length; from += 200) {
    const { status, stderr, stdout } = run(
      astGrep,
      [
        'scan',
        '--inline-rules',
        RULES,
        '--json=compact',
        '--no-ignore=hidden',
        '--no-ignore=vcs',
        ...files.slice(from, from + 200),
      ],
      cwd
    );
    if (status !== 0) throw new TemplateCheckError(`ast-grep failed:\n${stderr}`);
    for (const { file, range, ruleId, text } of JSON.parse(stdout)) {
      const { start, end } = range.byteOffset;
      found.get(resolve(cwd, file)).push({ kind: ruleId, start, end, text });
    }
  }
  for (const [file, nodes] of found) {
    if (nodes.length === 0) continue;
    const at = offsetsOf(sources.get(file));
    for (const node of nodes) Object.assign(node, { start: at(node.start), end: at(node.end) });
  }
  return found;
}

/** The project's configuration `base`, for a check of exactly `files`. */
const checkConfig = (base, files) => ({
  compilerOptions: CHECK_OPTIONS,
  extends: base,
  files,
  include: [],
  references: [],
});

/** `config` and the files it extends. One from a package is found through `node_modules`. */
function configChain(config) {
  const chain = new Set([config]);
  for (const file of chain) {
    const extended =
      /"extends"\s*:\s*("[^"]*"|\[[^\]]*\])/.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
    for (const [, name] of extended.matchAll(/"([^"]*)"/g)) {
      const base = resolve(dirname(file), name);
      const found = [base, `${base}.json`].find(
        (path) => path.endsWith('.json') && existsSync(path)
      );
      if (/^\.|^\/|^[a-z]:/i.test(name) && found !== undefined) chain.add(found);
    }
  }
  return [...chain];
}

/**
 * The project: its path aliases, its root files and every file of its own. `scratch` is an empty
 * directory. The files are listed together with the types of the check: a project that maps
 * `@statebloom/view` to its sources has these among its own files.
 */
function readProject(tsc, config, scratch) {
  const cwd = dirname(config);
  const shown = run(tsc, ['-p', config, '--showConfig'], cwd);
  if (shown.status !== 0) throw new TemplateCheckError(`tsc --showConfig failed:\n${shown.stdout}`);
  const { compilerOptions = {}, files = [] } = JSON.parse(shown.stdout);
  const roots = files.map((file) => resolve(cwd, file));
  writeFileSync(join(scratch, ENTRY), ENTRY_SOURCE);
  writeFileSync(join(scratch, CONFIG), JSON.stringify(checkConfig(config, [ENTRY, ...roots])));
  const listed = run(tsc, ['-p', CONFIG, '--listFilesOnly'], scratch)
    .stdout.split(/\r?\n/)
    .filter((line) => line !== '' && !/^\S.*error TS\d+/.test(line))
    .map((line) => resolve(scratch, line))
    .filter(
      (file) =>
        !file.split(sep).includes('node_modules') && dirname(file) !== scratch && existsSync(file)
    );
  return {
    files: [...new Set([...roots, ...listed])],
    paths: compilerOptions.paths,
    roots,
    verbatim: compilerOptions.verbatimModuleSyntax === true,
  };
}

/** The paths a specifier can stand for. The entries are relative to the file of `configs` that has them,
 * which `tsc --showConfig` does not say. */
function aliasesOf(paths, configs) {
  return (specifier) =>
    Object.entries(paths ?? {}).flatMap(([pattern, targets]) => {
      const [start, end] = pattern.split('*', 2);
      const whole =
        end === undefined
          ? specifier === start
          : specifier.startsWith(start) && specifier.endsWith(end);
      if (!whole) return [];
      const rest = specifier.slice(start.length, specifier.length - (end?.length ?? 0));
      return configs.flatMap((config) =>
        targets.map((target) => resolve(dirname(config), target.split('*').join(rest)))
      );
    });
}

/** Where `file` goes in the copy at `root`: under its whole path, so every relative path still holds. */
function mirrored(root, file) {
  const { root: drive } = parse(file);
  return join(root, drive.replaceAll(/[:\\/]/g, ''), relative(drive, file));
}

/** Copies each `package.json` and links each `node_modules` of the directories around `files`. */
function mirrorPackages(root, files) {
  const seen = new Set();
  for (const file of files) {
    for (let dir = dirname(file); !seen.has(dir); dir = dirname(dir)) {
      seen.add(dir);
      const manifest = join(dir, 'package.json');
      const modules = join(dir, 'node_modules');
      mkdirSync(mirrored(root, dir), { recursive: true });
      if (existsSync(manifest)) copyFileSync(manifest, mirrored(root, manifest));
      if (existsSync(modules)) symlinkSync(modules, mirrored(root, modules), 'junction');
    }
  }
}

/**
 * The tags that a file uses without importing, itself or through what it imports, the project file that
 * declares them. `aliases` gives the paths a specifier can stand for by `compilerOptions.paths`. A file
 * that reaches an alias whose module was not found is not judged: it could lead anywhere.
 */
function missingImports(rewritten, scanned, aliases, verbatim) {
  const declaredIn = new Map();
  const imports = new Map();
  const moduleAt = (path) => {
    const source = path.replace(/\.([cm]?)js$/, '.$1ts');
    return [source, `${path}.ts`, join(path, 'index.ts')].find((file) => scanned.has(file));
  };
  for (const [file, nodes] of scanned) {
    const targets = [];
    for (const { kind, text } of nodes) {
      if (kind === 'declared') {
        const tag = /^(?:readonly\s+)?['"]([^'"]+)/.exec(text)?.[1];
        if (tag !== undefined) declaredIn.set(tag, [...(declaredIn.get(tag) ?? []), file]);
      }
      const loads =
        kind === 'import' || kind === 'dynamic' || (verbatim && kind === 'type-names-import');
      if (!loads) continue;
      const specifier = /(['"])([^'"]+)\1[^'"]*$/.exec(text)?.[2];
      if (specifier === undefined) continue;
      if (/^\.\.?(?:\/|$)/.test(specifier)) {
        const target = moduleAt(resolve(dirname(file), specifier));
        if (target !== undefined) targets.push(target);
      } else {
        const paths = aliases(specifier);
        if (paths.length > 0) targets.push(paths.map(moduleAt).find((path) => path !== undefined));
        else if (specifier.startsWith('#')) targets.push(undefined);
      }
    }
    imports.set(file, targets);
  }
  const missing = [];
  for (const [file, { tags }] of rewritten) {
    const used = tags.filter(({ name }) => declaredIn.has(name));
    if (used.length === 0) continue;
    const reached = new Set([file]);
    for (const each of reached) for (const target of imports.get(each) ?? []) reached.add(target);
    if (reached.has(undefined)) continue;
    for (const { at, name } of used) {
      const modules = declaredIn.get(name);
      if (modules.some((module) => reached.has(module))) continue;
      const path = relative(dirname(file), modules[0]).replaceAll(sep, '/').replace(/\.ts$/, '.js');
      missing.push({
        file,
        at,
        rule: 'missing-import',
        message: `<${name}> is used without importing the module that registers it: import '${path.startsWith('.') ? path : `./${path}`}'.`,
      });
    }
  }
  return missing;
}

// `tsc` found a type that depends on itself. The project alone has none, or its own type check fails:
// the checks caused it, and the types they are about are `any`.
const CIRCULAR = new Set([2310, 2456, 2502, 2506, 7022, 7023, 7024]);

const SIGIL = { attribute: '', event: '@', flag: '?', property: '.' };

/** The message for what `tsc` said about a binding. */
function describe({ kind, name, naming, tag }, message) {
  const nearest = /Did you mean '"(.+?)"'\?/.exec(message)?.[1];
  if (kind === 'tag') {
    const suggestion =
      nearest === undefined
        ? 'Import the entry point that defines it, or declare an element of your own on HTMLElementTagNameMap.'
        : `Did you mean <${nearest}>?`;
    return { rule: 'unknown-tag', message: `Unknown tag <${tag}>. ${suggestion}` };
  }
  if (naming === true) {
    const what = kind === 'flag' ? 'attribute' : kind;
    const suggestion = nearest === undefined ? '' : ` Did you mean '${SIGIL[kind]}${nearest}'?`;
    return {
      rule: `unknown-${what}`,
      message: `Unknown ${kind === 'flag' ? 'boolean attribute' : kind} '${name}' on <${tag}>.${suggestion}`,
    };
  }
  // What lit itself takes in any place is no help to the reader.
  const told = message.replaceAll(
    /(?:unique symbol|Handled) \| | \| (?:unique symbol|Handled)\b/g,
    ''
  );
  return { rule: 'wrong-type', message: `'${name}' on <${tag}>: ${told}` };
}

/** The diagnostics of `tsc --pretty false`: `file(line,column): error TS1234: message`, then more lines. */
function readDiagnostics(output) {
  const diagnostics = [];
  for (const line of output.split(/\r?\n/)) {
    const found = /^(.+?)\((\d+),(\d+)\): error TS(\d+): (.*)$/.exec(line);
    if (found !== null) {
      const [, file, row, column, code, message] = found;
      diagnostics.push({
        file,
        line: Number(row),
        column: Number(column),
        code: Number(code),
        message,
      });
    } else if (/^error TS\d+/.test(line)) {
      throw new TemplateCheckError(`tsc could not check the project:\n${output}`);
    } else if (line !== '' && diagnostics.length > 0) diagnostics.at(-1).message += `\n${line}`;
  }
  return diagnostics;
}

/**
 * @param {string} config the project's tsconfig.json
 * @returns {{ files: number, templates: number, findings: { code?: number, column: number, file: string, line: number, message: string, rule: string }[] }}
 *   `code` is the number of the `tsc` error behind a finding
 */
export function checkTemplates(config) {
  if (!existsSync(config)) throw new TemplateCheckError(`${config} does not exist.`);
  const copy = realpathSync(mkdtempSync(join(tmpdir(), 'statebloom-templates-')));
  try {
    return checkInCopy(realpathSync(config), copy);
  } finally {
    rmSync(copy, { force: true, recursive: true });
  }
}

function checkInCopy(config, copy) {
  const cwd = dirname(config);
  const tsc = findTool(cwd, 'typescript', 'tsc');
  const astGrep = findTool(cwd, '@ast-grep/cli', 'ast-grep');
  const project = readProject(tsc, config, copy);
  const sources = new Map(project.files.map((file) => [file, readFileSync(file, 'utf8')]));
  const typescript = project.files.filter((file) => /(?<!\.d)\.[cm]?ts$/.test(file));
  const scanned = scan(astGrep, typescript, sources, cwd);

  const rewritten = new Map();
  let templates = 0;
  for (const [file, nodes] of scanned) {
    const of = (kind) => nodes.filter((node) => node.kind === kind);
    const calls = [
      ...of('template').map((node) => ({ ...node, foreign: false })),
      ...of('svg').map((node) => ({ ...node, foreign: true })),
    ];
    if (calls.length === 0 || !project.roots.includes(file)) continue;
    templates += calls.length;
    rewritten.set(
      file,
      rewriteTemplates(sources.get(file), {
        lives: of('live'),
        strings: of('string'),
        templates: calls,
        values: of('value'),
      })
    );
  }

  const configs = configChain(config);
  mirrorPackages(copy, [...configs, ...project.files]);
  for (const file of configs) copyFileSync(file, mirrored(copy, file));
  for (const [file, source] of sources) {
    writeFileSync(mirrored(copy, file), rewritten.get(file)?.text ?? source);
  }
  const home = dirname(mirrored(copy, config));
  writeFileSync(join(home, ENTRY), ENTRY_SOURCE);
  writeFileSync(
    join(home, CONFIG),
    JSON.stringify(
      checkConfig(`./${basename(config)}`, [
        ENTRY,
        ...project.roots.map((file) => relative(cwd, file)),
      ])
    )
  );
  const output = run(tsc, ['-p', CONFIG, '--pretty', 'false'], home).stdout;

  const originals = new Map([...rewritten.keys()].map((file) => [relative(cwd, file), file]));
  const raw = [];
  let checked = false;
  const starts = new Map();
  for (const { file: shown, line, column, code, message } of readDiagnostics(output)) {
    if (shown === ENTRY) {
      if (line === PLANTED_LINE) {
        checked = true;
        continue;
      }
      throw new TemplateCheckError(
        `the types of the check did not load from @statebloom/view: ${message}`
      );
    }
    const file = originals.get(shown.replaceAll('/', sep));
    if (file === undefined) continue;
    const { bindings, segments, text } = rewritten.get(file);
    if (!starts.has(file)) starts.set(file, lineStartsOf(text));
    const offset = starts.get(file)[line - 1] + column - 1;
    const segment = segments.find(({ start, end }) => offset >= start && offset < end);
    if (segment === undefined) continue;
    if (CIRCULAR.has(code)) {
      raw.push({
        file,
        at: segment.from + (segment.copy ? offset - segment.start : 0),
        origin: {},
        rule: 'unchecked',
        message: `The templates here could not be checked: give the template function a return type (TemplateResult). ${message}`,
      });
      continue;
    }
    if (segment.origin !== undefined) {
      raw.push({
        file,
        at: segment.origin.at,
        code,
        origin: segment.origin,
        ...describe(segment.origin, message),
      });
      continue;
    }
    // What `tsc` says about the check's own inserted text is not about a binding. It reports the arrow
    // function before every template as an unused comma operand, also a template inside a binding.
    if (!segment.copy) continue;
    const at = segment.from + offset - segment.start;
    let inner;
    for (const binding of bindings) {
      if (
        at >= binding.start &&
        at < binding.end &&
        (inner === undefined || binding.start > inner.start)
      ) {
        inner = binding;
      }
    }
    if (inner !== undefined) {
      raw.push({ file, at, code, origin: inner.origin, ...describe(inner.origin, message) });
    }
  }

  if (!checked) {
    throw new TemplateCheckError(
      `tsc did not check the types. Correct these errors first:\n${output}`
    );
  }

  // An unknown name leaves its value without a type, and an unknown tag all its bindings.
  const same = (a, b) => a.file === b.file && a.origin.element === b.origin.element;
  const own = raw.filter(
    (finding) =>
      !raw.some(
        (other) =>
          other !== finding &&
          same(other, finding) &&
          ((other.rule === 'unknown-tag' && finding.rule !== 'unknown-tag') ||
            (other.rule.startsWith('unknown-') &&
              other.origin.at === finding.origin.at &&
              finding.rule === 'wrong-type'))
      )
  );
  const findings = [];
  for (const { file, at, code, message, rule } of [
    ...own,
    ...missingImports(rewritten, scanned, aliasesOf(project.paths, configs), project.verbatim),
  ]) {
    const source = sources.get(file);
    const lines = source.split(LINE_END);
    const starts = lineStartsOf(source);
    const { line, column } = positionOf(starts, at);
    const template = scanned
      .get(file)
      .find(
        ({ kind, start, end }) => (kind === 'template' || kind === 'svg') && start <= at && at < end
      );
    // A circular type can be reported outside every template: at the name of the template function.
    const above = template === undefined ? [line] : [line, positionOf(starts, template.start).line];
    if (above.some((number) => lines[number - 2]?.includes(IGNORE))) continue;
    findings.push({ code, column, file, line, message, rule });
  }
  findings.sort((a, b) =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column
  );
  return { files: rewritten.size, findings, templates };
}
