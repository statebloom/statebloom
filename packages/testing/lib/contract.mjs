// `statebloom-contract [--base <ref>] [--fail-on-removed] [--json] [--root <dir>]`: what each `defineView` element of an
// application offers from outside (its attributes, properties and events), and what changed in that since a git ref.
//
// Both sides are read from source text, the working tree and the files git has at the ref, so nothing is built, run or
// checked out. The reader is the one that writes the manifests of StateBloom's own elements (declaration-reader.mjs), on
// the application's own TypeScript. What it cannot read, such as a tag built at run time, is listed as unread: a
// contract that leaves something out without saying so would look like a removal, or hide one.
//
// Exit: 0; 1 with --fail-on-removed when a tag, attribute, property or event is gone; 2 usage error, or a base git
// cannot read.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix, resolve, sep } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { sourceReader, squash } from './declaration-reader.mjs';

/**
 * @typedef {{ default?: string, name: string, type?: string }} Input
 * @typedef {{ attributes: Input[], events: { flags: string, name: string, type: string }[], file: string, line: number, properties: Input[], tag: string }} ContractElement
 * @typedef {{ file: string, fix: string, line: number, message: string }} Unread
 * @typedef {{ elements: ContractElement[], unread: Unread[] }} Contract
 * @typedef {{ after?: string, before?: string, change: 'added' | 'changed' | 'removed', kind: 'attribute' | 'element' | 'event' | 'property', name: string, tag: string }} Change
 */

const USAGE = [
  'Usage: statebloom-contract [--base <ref>] [--fail-on-removed] [--json] [--root <dir>]',
  '',
  'Lists the attributes, properties and events of each defineView element in src/. With --base it lists what',
  'changed since the working tree branched off from that git ref.',
  '',
  '  --base <ref>       a branch, tag or commit, such as origin/main',
  '  --fail-on-removed  exit 1 when a tag, attribute, property or event is gone; needs --base',
  '  --json             one JSON document on stdout',
  '  --root <dir>       the directory of the application (default: this one)',
];

class UsageError extends Error {}

function parseArgs(argv) {
  /** @type {{ base?: string, failOnRemoved: boolean, json: boolean, root: string }} */
  const options = { failOnRemoved: false, json: false, root: process.cwd() };
  for (let index = 0; index < argv.length; index++) {
    const [flag, inline] = argv[index].split(/=(.*)/s);
    const value = () => {
      const given = inline ?? argv[++index];
      if (!given || given.startsWith('-')) throw new UsageError(`${flag} needs a value`);
      return given;
    };
    if (flag === '--base') options.base = value();
    else if (flag === '--root') options.root = resolve(value());
    else if (argv[index] === '--fail-on-removed') options.failOnRemoved = true;
    else if (argv[index] === '--json') options.json = true;
    else throw new UsageError(`unknown argument "${argv[index]}"`);
  }
  if (options.failOnRemoved && options.base === undefined) {
    throw new UsageError('--fail-on-removed needs --base');
  }
  return options;
}

const isSource = (path) =>
  /\.[cm]?[jt]sx?$/.test(path) && !/\.(?:test|spec|d)\.[cm]?[jt]sx?$/.test(path);

/** The sources in the working tree, path from the root to text. */
function readWorkingTree(root) {
  let paths;
  try {
    paths = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' });
  } catch {
    throw new UsageError(`there is no src/ in ${root}`);
  }
  const files = paths.map((path) => `src/${path.split(sep).join('/')}`).filter(isSource);
  return new Map(files.toSorted().map((path) => [path, readFileSync(join(root, path), 'utf8')]));
}

function git(root, args, input) {
  const { error, status, stderr, stdout } = spawnSync('git', args, {
    cwd: root,
    input,
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (error) throw new UsageError(`git did not start: ${error.message}`);
  return { message: stderr.toString().trim(), ok: status === 0, stdout };
}

/** The commit the working tree branched off from `ref`, or that of `ref` when they share no history git has here. */
function baseCommit(root, ref) {
  const commit = git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]);
  if (!commit.ok) {
    throw new UsageError(
      `git does not have "${ref}" (${commit.message}). In CI, fetch it first: a checkout of one commit has no other.`
    );
  }
  const sha = commit.stdout.toString().trim();
  const shared = git(root, ['merge-base', sha, 'HEAD']);
  return shared.ok ? shared.stdout.toString().trim() : sha;
}

/** The sources git has at `commit`, in the shape of `readWorkingTree`. */
function readCommit(root, commit) {
  const listed = git(root, ['ls-tree', '-r', '-z', '--name-only', commit, '--', 'src']);
  if (!listed.ok) throw new UsageError(listed.message);
  const paths = listed.stdout.toString().split('\0').filter(isSource).toSorted();
  const objects = git(
    root,
    ['cat-file', '--batch'],
    paths.map((path) => `${commit}:./${path}\n`).join('')
  );
  const files = new Map();
  let at = 0;
  for (const path of paths) {
    const end = objects.stdout.indexOf('\n', at);
    const [, type, size] = objects.stdout.toString('utf8', at, end).split(' ');
    if (type !== 'blob') throw new UsageError(`git cannot read ${path} at ${commit}`);
    files.set(path, objects.stdout.toString('utf8', end + 1, end + 1 + Number(size)));
    at = end + 1 + Number(size) + 1;
  }
  return files;
}

/** The application's own TypeScript: a parser, and the functions that read its trees. */
async function loadTypeScript(root) {
  const { resolve: find } = createRequire(join(root, 'package.json'));
  const load = (name) => import(pathToFileURL(find(name)).href);
  try {
    find('typescript');
  } catch {
    throw new UsageError(`typescript is not installed in ${root}`);
  }
  let isNative = true;
  try {
    find('typescript/ast');
  } catch {
    isNative = false;
  }
  if (!isNative) {
    const { default: ts } = await load('typescript');
    return {
      close: () => {},
      parse: (path, text) => ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true),
      ts,
    };
  }
  // Version 7 has its syntax tree in a module of its own, and its parser in a process.
  const [ts, { API }] = await Promise.all([load('typescript/ast'), load('typescript/sync')]);
  const api = new API();
  return {
    close: () => api.close(),
    parse: (path, text) => api.createSourceFile(path, text).sourceFile,
    ts,
  };
}

/** What `formAssociated` gives an element beside its own options. */
const FORM_ATTRIBUTES = {
  disabled: 'boolean',
  name: 'string',
  required: 'boolean',
  value: 'string',
};
const FORM_VALUE = 'the value of formValue()';
const FORM_PROPERTIES = {
  defaultValue: FORM_VALUE,
  disabled: 'boolean',
  name: 'string',
  required: 'boolean',
  value: FORM_VALUE,
};
const FORM_EVENTS = { change: 'Event', input: 'InputEvent' };
const EVENT_FLAGS = 'bubbles: true, cancelable: false, composed: true';

/**
 * Reads the contract of every `defineView` element in `files`.
 *
 * @param {Map<string, string>} files
 * @param {{ parse: (path: string, text: string) => any, ts: any }} typescript
 * @returns {Contract}
 */
export function readContract(files, { parse, ts }) {
  const { constantsOf, declarationReader, literalValue, stringLiteralValue, unwrap } =
    sourceReader(ts);
  /** @type {Map<string, any>} */
  const parsed = new Map();
  const sourceOf = (path) => {
    if (!parsed.has(path)) parsed.set(path, parse(path, files.get(path) ?? ''));
    return parsed.get(path);
  };
  const withoutExtension = new Map(
    [...files.keys()].flatMap((path) => {
      const name = path.replace(/\.[cm]?[jt]sx?$/, '');
      /** @type {[string, string][]} */
      const names = [[name, path]];
      if (name.endsWith('/index')) names.push([name.slice(0, -'/index'.length), path]);
      return names;
    })
  );
  /** Each `{ imported as local }` of a file. */
  const importsOf = (sf) =>
    sf.statements
      .filter((statement) => ts.isImportDeclaration(statement))
      .flatMap((statement) => {
        const bindings = statement.importClause?.namedBindings;
        if (bindings === undefined || !ts.isNamedImports(bindings)) return [];
        return [...bindings.elements].map(({ name, propertyName }) => ({
          from: statement.moduleSpecifier.text,
          imported: (propertyName ?? name).text,
          local: name.text,
        }));
      });
  /** The constants a file can name: its own, and those it imports from another file of the application. */
  const constantsFor = (path, sf, imports) => {
    const constants = new Map();
    for (const { from, imported, local } of imports) {
      if (!from.startsWith('.')) continue;
      const target = posix.join(posix.dirname(path), from).replace(/\.[cm]?[jt]sx?$/, '');
      const file = withoutExtension.get(target);
      const constant = file && new Map(constantsOf(sourceOf(file))).get(imported);
      if (constant) constants.set(local, constant);
    }
    for (const [name, constant] of constantsOf(sf)) constants.set(name, constant);
    return constants;
  };

  /** @type {Contract} */
  const contract = { elements: [], unread: [] };
  for (const [path, text] of files) {
    if (!text.includes('defineView')) continue;
    const sf = sourceOf(path);
    const imports = importsOf(sf);
    const names = imports
      .filter(
        ({ from, imported }) => imported === 'defineView' && from.startsWith('@statebloom/view')
      )
      .map(({ local }) => local);
    if (names.length === 0) continue;
    const lineOf = (node) => sf.text.slice(0, node.getStart(sf)).split('\n').length;
    const constants = constantsFor(path, sf, imports);

    const readElement = (call) => {
      const problems = [];
      const note = (what, node) => {
        // A constant of another file is placed where it is used.
        const at = node.getSourceFile() === sf ? node : call;
        problems.push({ line: lineOf(at), what });
      };
      const reader = declarationReader(constants, note);
      const options = new Map(
        reader.entriesOf(call.arguments[0]).map(({ name, value }) => [name, value])
      );
      const tagNode = options.get('tag');
      const tag = tagNode === undefined ? undefined : readTag(tagNode, constants);
      const report = (label) => {
        for (const { line, what } of problems) {
          contract.unread.push({
            file: path,
            fix: 'Write it as a literal, or as a constant that this file declares or imports by a relative path.',
            line,
            message: `${label}: cannot read ${what}`,
          });
        }
      };
      if (tag === undefined) {
        // Without a tag nothing is registered, so there is no element to describe.
        if (tagNode !== undefined) note('the tag', tagNode);
        else if (problems.length === 0) return;
        report('defineView');
        return;
      }
      /** Runs one reader. A value it could not read in full is noted once, and keeps its name without a type. */
      const readOne = (read, entry) => {
        const before = problems.length;
        const result = read(entry);
        const isWhole = problems.length === before;
        problems.length = Math.min(problems.length, before + 1);
        return { isWhole, result };
      };
      const input = ({ default: initial, name, type }, isWhole) => ({
        name,
        ...(isWhole && { type: type.text }),
        ...(isWhole && initial !== undefined && { default: initial }),
      });
      /** @type {ContractElement} */
      const element = {
        attributes: [],
        events: [],
        file: path,
        line: lineOf(call),
        properties: [],
        tag,
      };
      for (const entry of reader.entriesOf(options.get('props'))) {
        const { isWhole, result } = readOne(reader.readOption, entry);
        element.attributes.push(...result.attributes.map((each) => input(each, isWhole)));
        element.properties.push(...result.members.map((each) => input(each, isWhole)));
      }
      for (const entry of reader.entriesOf(options.get('properties'))) {
        element.properties.push(readProperty(entry, constants));
      }
      for (const entry of reader.entriesOf(options.get('events'))) {
        const { result } = readOne(reader.readEvent, entry);
        element.events.push({
          name: entry.name ?? '',
          type: result?.type.text ?? 'CustomEvent',
          flags: result?.description ?? EVENT_FLAGS,
        });
      }
      if (options.has('formAssociated')) {
        const own = new Set(element.properties.map(({ name }) => name));
        const add = (names, target) => {
          for (const [name, type] of Object.entries(names)) {
            if (!own.has(name)) target.push({ name, type });
          }
        };
        add(FORM_ATTRIBUTES, element.attributes);
        add(FORM_PROPERTIES, element.properties);
        const events = new Set(element.events.map(({ name }) => name));
        for (const [name, type] of Object.entries(FORM_EVENTS)) {
          if (!events.has(name)) element.events.push({ name, type, flags: EVENT_FLAGS });
        }
      }
      contract.elements.push(element);
      report(tag);
    };
    const visit = (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        names.includes(node.expression.text)
      ) {
        readElement(node);
      }
      node.forEachChild(visit);
    };
    visit(sf);
  }

  /** `'x-y'`, a constant that holds it, or `tag('y')`, which adds the prefix of the application. */
  function readTag(node, constants) {
    const target = unwrap(node);
    if (ts.isIdentifier(target)) {
      const constant = constants.get(target.text)?.initializer;
      return constant === undefined || ts.isIdentifier(unwrap(constant))
        ? undefined
        : readTag(constant, constants);
    }
    if (ts.isCallExpression(target) && target.expression.getText() === 'tag') {
      const name = stringLiteralValue(target.arguments[0]);
      return name === undefined ? undefined : `sb-${name}`;
    }
    return stringLiteralValue(target);
  }

  /** A property has a default of any type. Without a cast the default itself says what changed. */
  function readProperty({ name, value }, constants) {
    if (ts.isAsExpression(value)) {
      const type = squash(value.type.getText());
      if (type !== 'const') return { name, type };
    }
    const target = unwrap(value);
    const literal = literalValue(target);
    if (literal !== undefined) return { name, type: typeof literal };
    const annotated = ts.isIdentifier(target) ? constants.get(target.text)?.type : undefined;
    return {
      name,
      type:
        annotated === undefined
          ? `typeof ${squash(target.getText())}`
          : squash(annotated.getText()),
    };
  }

  contract.elements.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  return contract;
}

const describeInput = ({ default: initial, type = 'type not read' }) =>
  `${type}${initial === undefined ? '' : `, default ${initial}`}`;
/** The type, and the flags that are not those an event has by default. */
const describeEvent = ({ flags, type }) => (flags === EVENT_FLAGS ? type : `${type}, ${flags}`);

const PARTS = /** @type {const} */ ([
  ['attribute', 'attributes', describeInput],
  ['property', 'properties', describeInput],
  ['event', 'events', describeEvent],
]);

/**
 * What changed from one contract to the next. An element that was added or removed is one change, without its parts.
 *
 * @param {ContractElement[]} before
 * @param {ContractElement[]} after
 * @returns {Change[]}
 */
export function compareContracts(before, after) {
  const changes = [];
  const old = new Map(before.map((element) => [element.tag, element]));
  const now = new Map(after.map((element) => [element.tag, element]));
  for (const tag of [...new Set([...old.keys(), ...now.keys()])].toSorted()) {
    const [was, is] = [old.get(tag), now.get(tag)];
    if (was === undefined || is === undefined) {
      changes.push({
        change: was === undefined ? 'added' : 'removed',
        kind: 'element',
        name: tag,
        tag,
      });
      continue;
    }
    for (const [kind, key, describe] of PARTS) {
      const parts = (element) => new Map(element[key].map((part) => [part.name, describe(part)]));
      const [first, second] = [parts(was), parts(is)];
      for (const name of new Set([...first.keys(), ...second.keys()])) {
        const [from, to] = [first.get(name), second.get(name)];
        if (from === to) continue;
        changes.push({
          change: from === undefined ? 'added' : to === undefined ? 'removed' : 'changed',
          kind,
          name,
          tag,
          ...(from !== undefined && { before: from }),
          ...(to !== undefined && { after: to }),
        });
      }
    }
  }
  return changes;
}

const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;

function* formatContract({ elements }) {
  for (const element of elements) {
    yield `${element.tag}  ${element.file}:${element.line}`;
    for (const [kind, key, describe] of PARTS) {
      for (const part of element[key]) yield `  ${kind} ${part.name}: ${describe(part)}`;
    }
  }
}

function* formatChanges(changes) {
  let current;
  for (const { after, before, change, kind, name, tag } of changes) {
    const sign = { added: '+', changed: '~', removed: '-' }[change];
    if (kind === 'element') {
      yield `${sign} ${tag}: ${change}`;
      current = tag;
      continue;
    }
    if (current !== tag) yield tag;
    current = tag;
    const text = change === 'changed' ? `${before} -> ${after}` : (after ?? before);
    yield `  ${sign} ${kind} ${name}: ${text}`;
  }
}

async function run(argv, print) {
  const { base, failOnRemoved, json, root } = parseArgs(argv);
  const files = readWorkingTree(root);
  const commit = base === undefined ? undefined : baseCommit(root, base);
  const typescript = await loadTypeScript(root);
  let contract;
  let previous;
  try {
    contract = readContract(files, typescript);
    if (commit !== undefined) previous = readContract(readCommit(root, commit), typescript);
  } finally {
    typescript.close();
  }
  const changes = previous && compareContracts(previous.elements, contract.elements);
  const removed = (changes ?? []).filter(({ change }) => change === 'removed');
  const ok = !failOnRemoved || removed.length === 0;
  if (json) {
    const document = {
      version: 1,
      ok,
      ...(changes && { base: { commit, ref: base }, changes }),
      ...contract,
    };
    print(JSON.stringify(document, null, 2));
    return ok ? 0 : 1;
  }
  const elements = count(contract.elements.length, 'element');
  if (changes === undefined) {
    for (const line of formatContract(contract)) print(line);
    print(`${contract.elements.length > 0 ? '\n' : ''}statebloom-contract: ${elements}`);
  } else {
    for (const line of formatChanges(changes)) print(line);
    const total = changes.length === 0 ? 'no change' : count(changes.length, 'change');
    print(
      `${changes.length > 0 ? '\n' : ''}statebloom-contract: ${elements}, ${total} since ${base} (${commit?.slice(0, 8)}), ${removed.length} removed`
    );
  }
  if (contract.unread.length > 0) {
    print('\nNot read, so a change there is not reported:');
    for (const { file, fix, line, message } of contract.unread) {
      print(`  ${file}:${line}  ${message}\n    Fix: ${fix}`);
    }
  }
  return ok ? 0 : 1;
}

/** The `bin` entry point: argv without the node and script paths. */
export async function runContractCli(argv) {
  const print = (line) => process.stdout.write(`${line}\n`);
  if (argv.includes('--help') || argv.includes('-h')) {
    for (const line of USAGE) print(line);
    return 0;
  }
  try {
    return await run(argv, print);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`statebloom-contract: ${error.message}\n`);
    return 2;
  }
}
