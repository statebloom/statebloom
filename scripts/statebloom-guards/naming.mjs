#!/usr/bin/env node
// scripts/statebloom-guards/naming.mjs — the naming rules a script can check
// (adrs/0048-naming.md). component-names.mjs holds the names of tags and factories.
//
// Usage: node scripts/statebloom-guards/naming.mjs [--root <dir>]   (pnpm run check:naming)
// Exit: 0 clean; 1 a violation, each printed with its remedy; 2 the guard could not run.
//
// Rules, the name an exception gives each, and what the exception lists under `names`:
//   file             a file under packages/*/src has a kebab-case name. The path of the file.
//   custom-property  a custom property that a manifest lists, or that a source or a stylesheet sets,
//                    starts with `--sb-`, or is one of `tailwindKeys`. The property.
//   event            an event of a manifest is lowercase kebab-case, and the detail type of a custom event
//                    is `<Element><Event>Detail`. The tag, a space, the event.
//   destroy          no exported interface, object type or class declares a member `destroy`. Its name.
//   subpath          a package subpath that is a module has no file extension; a stylesheet or a JSON file
//                    keeps its own. The specifier an application imports.
//   element-module   a module that registers a tag is named after it without the prefix, or is
//                    `<name>-element.ts` beside a `<name>.ts`. The path of the module.
//   create           an exported function whose result has a `dispose` or `subscribe` member starts with
//                    `create`, `open` or `mount`, or is one of `reactivePrimitives`. Its name.
//
// The lists and the exceptions are in scripts/naming-exceptions.json, each entry with its reason, and
// with the `issue` that removes it when there is one. An entry that matches nothing fails.
//
// Nothing has to be built: the types are read from the sources, and the import of another package of the
// workspace is resolved to its source. Tests are left out of every rule but `file`. What the guard cannot
// see: a property whose name is put together at run time, a tag registered outside a `define…()` function
// (@statebloom/devtools has four), and a factory whose result hides a cache or a timer.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import * as ts from 'typescript/ast';
import { API, SignatureKind, SymbolFlags } from 'typescript/sync';
import {
  ELEMENT_PACKAGES,
  readPackageSources,
  scanRegistrations,
} from '../gen-element-manifests.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { isTestFile, listFiles, parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

const DATA = 'scripts/naming-exceptions.json';
const RULES = {
  file: 'A source file has a kebab-case name.',
  'custom-property':
    'A custom property of the library starts with `--sb-`; only a Tailwind key goes without.',
  event:
    'A custom event is lowercase kebab-case, and the type of its detail is `<Element><Event>Detail`.',
  destroy: 'A handle is released with `dispose()`; nothing exported has a member `destroy`.',
  subpath: 'A package subpath that is a module has no file extension.',
  'element-module':
    'A module that registers a tag is named after the tag without its prefix; `<name>-element.ts` is only for one beside a `<name>.ts`.',
  create:
    'A function whose result has `dispose` or `subscribe` starts with `create`, `open` or `mount`.',
};

const KEBAB = '[a-z0-9]+(?:-[a-z0-9]+)*';
const FILE_NAME = new RegExp(String.raw`^${KEBAB}(?:\.${KEBAB})*$`);
const EVENT_NAME = new RegExp(`^${KEBAB}$`);
const MODULE_FILE = /\.[cm]?[jt]sx?$/;
const FACTORY = /^(?:create|open|mount)[A-Z]/;
/** A declaration in CSS, or in a string that holds CSS or a class such as `[--sb-x:1]`. */
const DECLARATION = /(?:^|[\s;{[(])(--[\w-]+)\s*:/g;

const pascal = (name) =>
  name.replaceAll(/(?:^|-)([a-z0-9])/g, (_match, letter) => letter.toUpperCase());
const nameOf = (tag) => tag.slice(tag.indexOf('-') + 1);
const isSource = (file) =>
  /\.[cm]?tsx?$/.test(file) && !isTestFile(file) && !/\.(?:test\.support|d)\.[cm]?tsx?$/.test(file);

/** @typedef {{ rule: keyof typeof RULES, name: string, problem: string }} Finding */

/** @returns {Finding[]} */
export function fileFindings(files) {
  return files
    .filter((file) => !FILE_NAME.test(basename(file)))
    .map((file) => ({ rule: 'file', name: file, problem: `${file} is not kebab-case.` }));
}

/** @returns {Finding[]} `elements`: the declarations of the manifests. */
export function eventFindings(elements) {
  return elements.flatMap(({ events = [], tagName }) =>
    events.flatMap(({ name, type }) => {
      const finding = (problem) => ({
        rule: /** @type {const} */ ('event'),
        name: `${tagName} ${name}`,
        problem,
      });
      if (!EVENT_NAME.test(name)) {
        return finding(`<${tagName}> fires \`${name}\`, which is not lowercase kebab-case.`);
      }
      const detail = /^CustomEvent<([\s\S]*)>$/.exec(type?.text ?? '')?.[1];
      const expected = `${pascal(nameOf(tagName))}${pascal(name)}Detail`;
      if (detail === undefined || detail.replace(/<[\s\S]*$/, '') === expected) return [];
      return finding(
        `the detail of \`${name}\` on <${tagName}> is \`${detail}\`; its type is named \`${expected}\`.`
      );
    })
  );
}

/** @returns {Finding[]} `manifests`: the package.json of each package. */
export function subpathFindings(manifests) {
  return manifests.flatMap(({ exports = {}, name }) =>
    Object.keys(exports)
      .filter((subpath) => MODULE_FILE.test(subpath))
      .map((subpath) => ({
        rule: /** @type {const} */ ('subpath'),
        name: `${name}${subpath.slice(1)}`,
        problem: `${name} exports the module \`${subpath}\` with its file extension.`,
      }))
  );
}

/** @returns {Finding[]} `registrations`: `{ path, tag }`, `files`: every file of the packages' sources. */
export function elementModuleFindings(registrations, files) {
  const tags = new Map();
  for (const { path, tag } of registrations) tags.set(path, [...(tags.get(path) ?? []), tag]);
  const known = new Set(files);
  return [...tags].flatMap(([path, registered]) => {
    const names = registered.map(nameOf);
    const stem = basename(path).replace(/\.ts$/, '');
    // A compound registers its parts too, and its module is named after one of its tags.
    if (names.includes(stem)) return [];
    const name = stem.replace(/-element$/, '');
    if (name !== stem && names.includes(name) && known.has(join(dirname(path), `${name}.ts`))) {
      return [];
    }
    return {
      rule: /** @type {const} */ ('element-module'),
      name: path,
      problem: `${path} registers <${registered[0]}>, so its name is \`${names[0]}.ts\`.`,
    };
  });
}

/** Import specifier to source file, for each module the packages export from `dist/`. */
function sourcePaths(root, packages) {
  return Object.fromEntries(
    packages.flatMap(({ directory, manifest }) =>
      Object.entries(manifest.exports ?? {}).flatMap(([subpath, target]) => {
        const built = /^\.\/dist\/(.*)\.d\.ts$/.exec(target?.types ?? '')?.[1];
        const source = join(root, 'packages', directory, 'src', `${built}.ts`);
        return built !== undefined && existsSync(source)
          ? [[`${manifest.name}${subpath.slice(1)}`, [source]]]
          : [];
      })
    )
  );
}

const isExported = (node) =>
  node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;

/** The exported types of `sourceFile` that declare a member `destroy`. */
function destroyable(sourceFile) {
  const isDestroy = (member) => member.name?.getText(sourceFile) === 'destroy';
  const declaresIt = (node) => {
    if (ts.isInterfaceDeclaration(node)) return node.members.some(isDestroy);
    if (ts.isClassDeclaration(node)) return node.members.some(isDestroy);
    return (
      ts.isTypeAliasDeclaration(node) &&
      ts.isTypeLiteralNode(node.type) &&
      node.type.members.some(isDestroy)
    );
  };
  return sourceFile.statements
    .filter((node) => isExported(node) && declaresIt(node))
    .map((node) => node.name?.text ?? 'default');
}

/** The custom properties `sourceFile` sets, the names of constants among them as `{ constant }`. */
function propertiesSet(sourceFile, constants) {
  const found = [];
  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      for (const [, name] of node.text.matchAll(DECLARATION)) found.push(name);
    } else if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name)) {
      if (node.name.text.startsWith('--')) found.push(node.name.text);
    } else if (
      ts.isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      ts.isStringLiteral(node.initializer) &&
      node.initializer.text.startsWith('--')
    ) {
      constants.set(node.name.getText(sourceFile), node.initializer.text);
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'setProperty'
    ) {
      const [name] = node.arguments;
      if (name !== undefined && ts.isStringLiteral(name)) {
        if (name.text.startsWith('--')) found.push(name.text);
      } else if (name !== undefined && ts.isIdentifier(name)) found.push({ constant: name.text });
    }
    node.forEachChild(visit);
  };
  visit(sourceFile);
  return found;
}

/** The custom properties a stylesheet declares. */
const propertiesDeclared = (css) => {
  const code = css.replaceAll(/\/\*[\s\S]*?\*\//g, ' ');
  return [...code.matchAll(DECLARATION), ...code.matchAll(/@property\s+(--[\w-]+)/g)].map(
    ([, name]) => name
  );
};

/**
 * What the compiler reads from `files`: the custom properties each sets, the types with a member
 * `destroy`, and the exported functions whose result has a `dispose` or `subscribe` member.
 */
function readSources(root, files, paths) {
  const api = new API({ cwd: root });
  try {
    const { options } = api.parseJsonConfigFileContent(
      {
        compilerOptions: {
          allowJs: false,
          exactOptionalPropertyTypes: true,
          lib: ['ESNext', 'DOM', 'DOM.Iterable'],
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          noEmit: true,
          skipLibCheck: true,
          strict: true,
          target: 'ES2022',
          types: [],
        },
      },
      { configDirectory: root }
    );
    const program = api.createProgram(
      files.map((file) => join(root, file)),
      { ...options, paths }
    );
    const { checker } = program.getProject();
    const constants = new Map();
    const properties = [];
    const destroy = [];
    const factories = new Map();
    /** The members that make `type`, or what it is a promise of, something to release. */
    const releases = (type) => {
      const settled = checker.getNonNullableType(checker.getAwaitedType(type) ?? type);
      const parts = settled.isUnionType() ? settled.getTypes() : [settled];
      return ['dispose', 'subscribe'].filter((member) =>
        parts.some((part) => checker.getPropertyOfType(part, member) !== undefined)
      );
    };
    for (const file of files) {
      const sourceFile = program.getSourceFile(join(root, file));
      if (sourceFile === undefined) throw new UsageError(`the compiler did not read ${file}`);
      for (const name of propertiesSet(sourceFile, constants)) properties.push({ file, name });
      for (const name of destroyable(sourceFile)) destroy.push({ file, name });
      const module = checker.getSymbolAtLocation(sourceFile);
      for (const symbol of module === undefined ? [] : checker.getExportsOfModule(module)) {
        const target =
          (symbol.flags & SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol);
        if ((target.flags & (SymbolFlags.Function | SymbolFlags.Variable)) === 0) continue;
        const members = checker
          .getSignaturesOfType(checker.getTypeOfSymbol(target), SignatureKind.Call)
          .flatMap((signature) => releases(checker.getReturnTypeOfSignature(signature)));
        // A module that exports it again under the same name adds nothing.
        if (members.length > 0 && (symbol === target || !factories.has(symbol.name))) {
          factories.set(symbol.name, { file, members: [...new Set(members)] });
        }
      }
    }
    return {
      destroy,
      factories,
      properties: properties.flatMap(({ file, name }) => {
        const property = typeof name === 'string' ? name : constants.get(name.constant);
        return property === undefined ? [] : [{ file, name: property }];
      }),
    };
  } finally {
    api.close();
  }
}

/** @returns {Finding[]} The first place of each custom property that has no `--sb-`. */
export function propertyFindings(properties) {
  const first = new Map();
  for (const { file, name } of properties) {
    if (!name.startsWith('--sb-') && !first.has(name)) first.set(name, file);
  }
  return [...first].map(([name, file]) => ({
    rule: 'custom-property',
    name,
    problem: `${file} sets \`${name}\`, which has no \`--sb-\`.`,
  }));
}

/** What is wrong with the findings and with the entries of the data file. */
export function namingProblems(findings, data) {
  const problems = [];
  const allowed = new Map(Object.keys(RULES).map((rule) => [rule, new Map()]));
  const used = new Set();
  const list = (rule, name, entry, where) => {
    const names = allowed.get(rule);
    if (names === undefined) {
      problems.push(
        `${DATA}: \`${rule}\` is no rule. The rules are ${[...allowed.keys()].join(', ')}.`
      );
    } else if (names.has(name))
      problems.push(`${DATA}: \`${name}\` is listed twice for \`${rule}\`.`);
    else names.set(name, where);
    if (!entry.reason?.trim())
      problems.push(`${DATA}: \`${name}\` in ${where} needs a \`reason\`.`);
  };
  for (const entry of data.tailwindKeys) {
    list('custom-property', entry.name, entry, 'tailwindKeys');
  }
  for (const entry of data.reactivePrimitives) {
    list('create', entry.name, entry, 'reactivePrimitives');
  }
  for (const entry of data.exceptions) {
    for (const name of entry.names) list(entry.rule, name, entry, 'exceptions');
  }
  for (const { name, problem, rule } of findings) {
    const names = allowed.get(rule) ?? new Map();
    // A Tailwind namespace is listed as `--color-*`.
    const key = names.has(name)
      ? name
      : [...names.keys()].find(
          (entry) => entry.endsWith('*') && name.startsWith(entry.slice(0, -1))
        );
    if (key === undefined) {
      problems.push(
        `[${rule}] ${problem} ${RULES[rule]} Rename it, or add \`${name}\` with a reason to ${DATA}.`
      );
    } else used.add(`${rule} ${key}`);
  }
  for (const [rule, names] of allowed) {
    for (const [name, where] of names) {
      if (!used.has(`${rule} ${name}`)) {
        problems.push(
          `${DATA}: \`${name}\` in ${where} matches nothing that breaks \`${rule}\`. Remove it.`
        );
      }
    }
  }
  return problems;
}

function readJson(root, file) {
  const path = join(root, file);
  if (!existsSync(path)) throw new UsageError(`${file} does not exist under ${root}`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const data = readJson(root, DATA);
  const packages = readdirSync(join(root, 'packages'))
    .filter((directory) => existsSync(join(root, 'packages', directory, 'package.json')))
    .map((directory) => ({
      directory,
      manifest: readJson(root, `packages/${directory}/package.json`),
    }));
  const files = listFiles(
    root,
    packages.map(({ directory }) => `packages/${directory}/src`),
    () => true
  );
  const sources = files.filter(isSource);
  if (sources.length === 0) throw new UsageError('found no source file; nothing was checked');
  const elements = ELEMENT_PACKAGES.flatMap((name) => {
    const manifest = `packages/${name}/custom-elements.json`;
    return readJson(root, manifest).modules.flatMap(({ declarations }) =>
      declarations
        .filter(({ tagName }) => tagName !== undefined)
        .map((declaration) => ({ ...declaration, manifest }))
    );
  });
  const registrations = ELEMENT_PACKAGES.flatMap((name) =>
    scanRegistrations(readPackageSources(root, name)).map(({ path, tag }) => ({
      path: `packages/${name}/${path}`,
      tag,
    }))
  );
  const { destroy, factories, properties } = readSources(
    root,
    sources,
    sourcePaths(root, packages)
  );
  const sheets = listFiles(root, ['packages'], (file) =>
    /^packages\/[^/]+\/(?:(?:src|themes)\/.+|[^/]+)\.css$/.test(file)
  );
  /** @type {Finding[]} */
  const findings = [
    ...fileFindings(files),
    ...propertyFindings([
      ...properties,
      ...sheets.flatMap((file) =>
        propertiesDeclared(readFileSync(join(root, file), 'utf8')).map((name) => ({ file, name }))
      ),
      ...elements.flatMap(({ cssProperties = [], manifest }) =>
        cssProperties.map(({ name }) => ({ file: manifest, name }))
      ),
    ]),
    ...eventFindings(elements),
    ...destroy.map(({ file, name }) => ({
      rule: /** @type {const} */ ('destroy'),
      name,
      problem: `${file}: \`${name}\` has a member \`destroy\`.`,
    })),
    ...subpathFindings(packages.map(({ manifest }) => manifest)),
    ...elementModuleFindings(registrations, files),
    ...[...factories]
      .filter(([name]) => !FACTORY.test(name))
      .map(([name, { file, members }]) => ({
        rule: /** @type {const} */ ('create'),
        name,
        problem: `${file}: the result of \`${name}()\` has \`${members.join('` and `')}\`.`,
      })),
  ];
  const problems = namingProblems(findings, data);
  if (problems.length > 0) {
    console.log('FAIL naming (adrs/0048-naming.md):');
    for (const problem of problems) console.log(`  - ${problem}`);
    return 1;
  }
  console.log(
    `OK naming: ${files.length} file(s), ${elements.length} element(s) and ${factories.size} factory(ies) checked.`
  );
  return 0;
}

if (isEntryPoint(import.meta.url)) await runGuard('naming', () => main(process.argv.slice(2)));
