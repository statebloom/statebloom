#!/usr/bin/env node
// scripts/gen-element-manifests.mjs
//
// Generates the editor and tooling metadata of the two element-registering packages from their
// source, so it cannot drift from the elements it describes:
//   - packages/{view,ui}/custom-elements.json  a Custom Elements Manifest (schema 2.1.0)
//   - packages/{view,ui}/web-types.json        JetBrains web-types, derived from that manifest
//   - the `<!-- generated:ui-styling-hooks -->` region of packages/ui/README.md, the per-element
//     table of tag, `:state()`, `data-*`, tokens and sizes
// `node scripts/check-statebloom-generated.mjs --write` runs this; without `--write` it regenerates
// and fails when a committed file differs, so CI rejects a change to an element that left its
// metadata behind.
//
// How the source is read. A syntax tree, not the type checker: each `src/**/*.ts` file is parsed
// alone, so no type information is needed. The parser is TypeScript 7's: `typescript/sync` starts the
// native compiler as a child process, which `scanElements` closes when it is done. A syntax tree was
// chosen over a pattern scanner because the facts it reads are nested in the class structure: a
// `customStates.set('open', …)` call belongs to the class that contains it, a getter and its setter
// are one member, a template literal tag (`${prefix}-select`) has to be evaluated, and JSDoc has to
// be found by position. A scanner would need its own brace and string tracking to get those right.
//
// What is read, per `export function define…` in a module:
//   - the element: each `defineElement(tag, Class)` call in the
//     body gives the tag (a `${prefix}-name` template or the parameter's `resolveTag('name')`
//     default, with the default prefix `sb`) and the class, which must be declared in the same
//     file. A tag expression it cannot evaluate throws, so a new registration style fails here
//     rather than disappearing from the manifest. Classes are listed in registration order.
//   - a class that extends `declaredElement(name)` or `declaredOptions(name, Base)`: the
//     `declareElement({…})` call the constant `name` holds. It gives the attributes, the options as properties, the events, the `size` values and
//     the descriptions (the comment on each entry). Its entries have to be literals; `…spread` of a
//     constant of the package and a constant list of choices are followed. An entry it cannot read
//     throws. The class's own members are read as below.
//   - for any other class, `static observedAttributes` (a getter or a property whose value is an array of string
//     literals): the attributes. A class that does not declare one inherits its same-file base's.
//   - public instance accessors and fields, not `_`-prefixed and not tagged `@internal`: the
//     properties. A getter without a setter is `readonly`. A class that extends one of the
//     `CONFIGURATION_BASES` (`TemplateElement<Config>`) without
//     its own `configuration` gets one typed `Config`, and one of the `MESSAGE_BASES` types `messages`
//     the same way. A base class in another file is followed when that file registers an element too
//     (`GridElement`, which `sb-table` shares).
//   - a class that extends `formControl(Base)` is read as one that extends `Base`. Such a class, and one
//     that extends `FormAssociatedElement`, also gets the public members of `FormControlElement` (and
//     of that base) and the form attributes, unless its declaration lists them.
//   - `new CustomEvent('name', { bubbles, cancelable, composed })` in the class: the events. A call to
//     `reportInput`, `reportChange` or `reportChoice` there declares `input`, `change` or both.
//   - `customStates.set('name', …)` or `states.add('name')` in the class: `cssStates`. For a class
//     that extends a base in another package (`ui` extending `view`'s `FormAssociatedElement`), the
//     base's states and members are read from that package's sources.
//   - `var(--name)` in any string or template literal of the module: `cssProperties`. This is
//     module-wide, because a module's styles are shared by its classes; a property read only inside
//     a utility class name (`bg-accent`) is not seen.
//   - `data-*` names in string and template literals of the module, and the `size` values of the
//     element's configuration interface: the README table only. They are not in the manifest, which
//     has no field for an attribute the element writes but never reads.
// Descriptions come from the first paragraph of the member's own JSDoc; a member without one has
// none. Slots and parts are empty on purpose (light DOM, no `part` attribute).
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript/ast';
import { API } from 'typescript/sync';
import { isEntryPoint } from './lib/entry-point.mjs';
import { stampRegions } from './lib/statebloom-generated.mjs';

/** Packages whose elements are described, and the manifests written next to their package.json. */
export const ELEMENT_PACKAGES = ['view', 'ui'];
/** The README regions stamped with a per-element table. */
const README_TABLES = [
  {
    path: 'packages/ui/README.md',
    region: 'ui-styling-hooks',
    pkg: 'ui',
    options: { sizes: true },
  },
  {
    path: 'packages/view/README.md',
    region: 'view-element-hooks',
    pkg: 'view',
    options: { events: true },
  },
];
/** The committed files this generator writes, relative to the repository root. */
export const ELEMENT_MANIFEST_ARTIFACTS = [
  ...ELEMENT_PACKAGES.flatMap((pkg) => [
    `packages/${pkg}/custom-elements.json`,
    `packages/${pkg}/web-types.json`,
  ]),
  ...README_TABLES.map(({ path }) => path),
];

/** The tag prefix `resolveTag()` yields before `configureTagPrefix()` runs. */
const DEFAULT_PREFIX = 'sb';
const SUFFIX_NOTE =
  'The tag is configurable — pass a different value to the factory to override it.';
const CONFIGURATION_NOTE =
  "The element's whole configuration. Set it as a property (`.configuration = {...}`); it is not an observed attribute.";

/** Generic base classes, with the index of the type argument that types their `configuration`. */
const CONFIGURATION_BASES = new Map([
  ['ConfigurationElement', 0],
  ['GridElement', 2],
  ['MessageTemplateElement', 0],
  ['TemplateElement', 0],
]);

/** Generic base classes with a `messages` property: the index of the type argument that types it, and
 * its default. */
const MESSAGE_BASES = new Map([
  ['FormAssociatedElement', { index: 3, initial: 'FormMessages' }],
  ['GridElement', { index: 4, initial: 'GridMessages' }],
  ['MessageTemplateElement', { index: 1 }],
]);
const MESSAGES_NOTE = 'Overrides the built-in text for this element.';

/** The mixin that adds the form members, the class that has them, and the base class made with it. */
const FORM_MIXIN = 'formControl';
const FORM_MEMBERS = 'FormControlElement';
const FORM_BASE = 'FormAssociatedElement';
/** The mixin that adds declared options to a base class of its own. */
const OPTIONS_MIXIN = 'declaredOptions';
/** The attributes every form control takes. */
const FORM_ATTRIBUTES = { disabled: 'boolean', name: 'string', required: 'boolean' };

// ── Source reading ───────────────────────────────────────────────────────────

const TEST_FILE = /(\.test|\.test\.support|\.browser\.test|\.d)\.ts$|(^|\/)test-setup\.ts$/;

/** `src/**\/*.ts` of a package, as `{ path: 'src/x.ts', text }` sorted by path. */
export function readPackageSources(root, pkg) {
  const srcDir = join(root, 'packages', pkg, 'src');
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith('.ts')) {
        const path = relative(join(root, 'packages', pkg), full)
          .split(sep)
          .join('/');
        if (!TEST_FILE.test(path)) out.push({ path, text: readFileSync(full, 'utf8') });
      }
    }
  };
  walk(srcDir);
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

const squash = (text) => text.replaceAll(/\s+/g, ' ').trim();

/**
 * The first paragraph of the JSDoc immediately before `node`, as plain text (`{@link X}` becomes
 * `` `X` ``), and whether the comment carries `@internal`.
 */
function docOf(sf, node) {
  const ranges = ts.getLeadingCommentRanges(sf.text, node.getFullStart()) ?? [];
  const docs = ranges.filter((range) => sf.text.startsWith('/**', range.pos));
  const last = docs.at(-1);
  if (last === undefined) return { summary: '', internal: false };
  const lines = sf.text
    .slice(last.pos + 3, last.end - 2)
    .split('\n')
    .map((line) => line.replace(/^\s*\*? ?/, '').trimEnd());
  const internal = lines.some((line) => /^@internal\b/.test(line));
  const paragraph = [];
  for (const line of lines) {
    if (line.startsWith('@')) break;
    if (line === '') {
      if (paragraph.length > 0) break;
      continue;
    }
    paragraph.push(line);
  }
  const summary = squash(paragraph.join(' ')).replaceAll(
    /\{@link\s+([^}|\s]+)(?:\s*\|?\s*[^}]*)?\}/g,
    (_m, target) => `\`${target}\``
  );
  return { summary, internal };
}

const hasModifier = (node, kind) => (node.modifiers ?? []).some((m) => m.kind === kind);

function stringLiteralValue(node) {
  return node !== undefined &&
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : undefined;
}

/** Every string-ish literal text under `node` (string, template head, middle, tail). */
function literalTexts(node) {
  const out = [];
  const visit = (n) => {
    if (
      ts.isStringLiteral(n) ||
      ts.isNoSubstitutionTemplateLiteral(n) ||
      ts.isTemplateHead(n) ||
      ts.isTemplateMiddle(n) ||
      ts.isTemplateTail(n)
    ) {
      out.push(n.text);
    }
    n.forEachChild(visit);
  };
  visit(node);
  return out;
}

/** The tag a `defineElement(tagExpr, …)` call registers, with the default prefix. */
function evaluateTag(expression, fn, path) {
  const fail = (why) => {
    throw new Error(
      `gen-element-manifests: ${path}: cannot evaluate the tag in \`${fn.name.text}()\` (${why}). ` +
        'Teach scripts/gen-element-manifests.mjs the new registration style.'
    );
  };
  const resolveTagName = (init) => {
    if (
      init !== undefined &&
      ts.isCallExpression(init) &&
      ts.isIdentifier(init.expression) &&
      init.expression.text === 'resolveTag'
    ) {
      const name = stringLiteralValue(init.arguments[0]);
      if (name !== undefined) return `${DEFAULT_PREFIX}-${name}`;
    }
    return undefined;
  };
  const parameter = (name) =>
    fn.parameters.find((p) => ts.isIdentifier(p.name) && p.name.text === name);

  const literal = stringLiteralValue(expression);
  if (literal !== undefined) return literal;
  if (ts.isIdentifier(expression)) {
    const tag = resolveTagName(parameter(expression.text)?.initializer);
    return tag ?? fail(`parameter \`${expression.text}\` has no \`resolveTag('…')\` default`);
  }
  if (ts.isTemplateExpression(expression)) {
    let text = expression.head.text;
    for (const span of expression.templateSpans) {
      const prefixParameter = ts.isIdentifier(span.expression)
        ? parameter(span.expression.text)
        : undefined;
      if (prefixParameter === undefined) fail('a template placeholder is not a parameter');
      text += DEFAULT_PREFIX + span.literal.text;
    }
    return text;
  }
  return fail(`unsupported expression \`${expression.getText()}\``);
}

/** Registrations in a file: `[{ fn, tag, className }]` in source order. */
function findRegistrations(sf) {
  const classes = new Set();
  for (const statement of sf.statements) {
    if (ts.isClassDeclaration(statement) && statement.name) classes.add(statement.name.text);
  }
  const found = [];
  for (const statement of sf.statements) {
    if (!ts.isFunctionDeclaration(statement) || !statement.name || !statement.body) continue;
    if (!/^define[A-Z]/.test(statement.name.text)) continue;
    const visit = (n) => {
      if (
        ts.isCallExpression(n) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text === 'defineElement' &&
        n.arguments.length >= 2 &&
        ts.isIdentifier(n.arguments[1]) &&
        classes.has(n.arguments[1].text)
      ) {
        found.push({
          fn: statement,
          fnName: statement.name.text,
          tag: evaluateTag(n.arguments[0], statement, sf.fileName),
          className: n.arguments[1].text,
        });
      }
      n.forEachChild(visit);
    };
    visit(statement.body);
  }
  return found;
}

/** The expression a class extends. */
const heritageOf = (cls) =>
  cls.heritageClauses?.find((c) => c.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];

/** What a class extends, as `{ expression, typeArguments }`, without the mixin around it. */
function extendsOf(cls) {
  const type = heritageOf(cls);
  const call = type?.expression;
  if (call === undefined || !ts.isCallExpression(call)) return type;
  const mixin = call.expression.getText();
  if (mixin !== FORM_MIXIN && mixin !== OPTIONS_MIXIN) return type;
  const base = call.arguments[mixin === OPTIONS_MIXIN ? 1 : 0];
  return ts.isExpressionWithTypeArguments(base) ? base : { expression: base };
}

const isFormControl = (cls) =>
  heritageOf(cls)?.expression.getText().startsWith(`${FORM_MIXIN}(`) === true ||
  extendsOf(cls)?.expression.getText() === FORM_BASE;

/** `[derived, …bases]` of a class through the `extends` clauses that name one of `classes`. */
function classChain(classes, cls) {
  const chain = [];
  let current = cls;
  while (current !== undefined && !chain.includes(current)) {
    chain.push(current);
    const base = extendsOf(current)?.expression;
    current = base !== undefined && ts.isIdentifier(base) ? classes.get(base.text) : undefined;
  }
  return chain;
}

function superclassOf(cls) {
  const type = extendsOf(cls);
  return type === undefined ? undefined : { name: type.expression.getText(), type };
}

function stringArray(node) {
  if (node === undefined) return undefined;
  const target = ts.isAsExpression(node) || ts.isSatisfiesExpression(node) ? node.expression : node;
  if (!ts.isArrayLiteralExpression(target)) return undefined;
  const values = target.elements.map((e) => stringLiteralValue(e));
  return values.every((v) => v !== undefined) ? values : undefined;
}

function observedAttributesOf(sf, chain) {
  for (const cls of chain) {
    for (const member of cls.members) {
      if (
        !member.name ||
        !hasModifier(member, ts.SyntaxKind.StaticKeyword) ||
        member.name.getText() !== 'observedAttributes'
      ) {
        continue;
      }
      let node;
      if (ts.isGetAccessorDeclaration(member)) {
        const ret = member.body?.statements.find(ts.isReturnStatement);
        node = ret?.expression;
      } else if (ts.isPropertyDeclaration(member)) {
        node = member.initializer;
      }
      const values = stringArray(node);
      if (values === undefined) {
        throw new Error(
          `gen-element-manifests: ${sf.fileName}: \`${cls.name?.text}.observedAttributes\` is not an array of string literals.`
        );
      }
      return values;
    }
  }
  return [];
}

/** Skip `as const`, `satisfies T` and parentheses. */
function unwrap(node) {
  return node !== undefined &&
    (ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isParenthesizedExpression(node))
    ? unwrap(node.expression)
    : node;
}

/** The value of a literal string, number or boolean, or `undefined`. */
function literalValue(node) {
  if (node === undefined) return undefined;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand)
  ) {
    return -Number(node.operand.text);
  }
  return stringLiteralValue(node);
}

/** The top-level constants of a file, as `[name, variable declaration]`. */
const constantsOf = (sf) =>
  sf.statements
    .filter((statement) => ts.isVariableStatement(statement))
    .flatMap((statement) => [...statement.declarationList.declarations])
    .filter((declaration) => ts.isIdentifier(declaration.name))
    .map((declaration) => [declaration.name.text, declaration]);

/** The type of a platform event an element can declare as `'native'`. */
const NATIVE_EVENTS = { change: 'Event', click: 'PointerEvent', input: 'InputEvent' };

/** The events a call to one of the shared value reporters fires (`forms/value-events.ts`). */
const VALUE_REPORTERS = {
  reportChange: ['change'],
  reportChoice: ['input', 'change'],
  reportInput: ['input'],
};
const VALUE_EVENTS = {
  change: 'The value is committed.',
  input: 'The value changes.',
};

/** The `declareElement({…})` object behind a class that extends `declaredElement(name)` or
 * `declaredOptions(name, Base)`, or `undefined`. */
function declarationOf(chain, constants, path) {
  for (const cls of chain) {
    const call = [superclassOf(cls)?.type.expression, heritageOf(cls)?.expression].find(
      (node) =>
        node !== undefined &&
        ts.isCallExpression(node) &&
        ['declaredElement', OPTIONS_MIXIN].includes(node.expression.getText())
    );
    if (call === undefined) continue;
    const name = call.arguments[0]?.getText();
    const declare = unwrap(constants.get(name)?.initializer);
    if (
      declare === undefined ||
      !ts.isCallExpression(declare) ||
      declare.expression.getText() !== 'declareElement' ||
      !ts.isObjectLiteralExpression(declare.arguments[0])
    ) {
      throw new Error(
        `gen-element-manifests: ${path}: \`${name}\` is not a constant that holds \`declareElement({ … })\`.`
      );
    }
    return declare.arguments[0];
  }
  return undefined;
}

/** What a declaration says, in the shape `scanParsed` returns for an element. */
function readDeclaration(object, constants, path) {
  const fail = (what, node) => {
    throw new Error(
      `gen-element-manifests: ${path}: cannot read ${what} from \`${squash(node.getText()).slice(0, 80)}\`. ` +
        'Write it as a literal, or teach scripts/gen-element-manifests.mjs the new form.'
    );
  };
  /** The entries of an object literal, with those of the constants it spreads. */
  const entriesOf = (node) => {
    const target = unwrap(node);
    if (target === undefined) return [];
    if (!ts.isObjectLiteralExpression(target)) return fail('an object', target);
    return target.properties.flatMap((entry) => {
      if (ts.isSpreadAssignment(entry)) {
        const spread = constants.get(entry.expression.getText())?.initializer;
        return spread === undefined ? fail('a spread', entry) : entriesOf(spread);
      }
      if (!ts.isPropertyAssignment(entry)) return fail('an entry', entry);
      const name = ts.isIdentifier(entry.name) ? entry.name.text : stringLiteralValue(entry.name);
      return [{ name, node: entry, value: entry.initializer }];
    });
  };
  const strings = (node, what) => {
    const target = unwrap(node);
    const list =
      target !== undefined && ts.isIdentifier(target)
        ? constants.get(target.text)?.initializer
        : target;
    return stringArray(unwrap(list)) ?? fail(what, node);
  };
  const top = new Map(entriesOf(object).map(({ name, value }) => [name, value]));
  const attributes = [];
  const members = [];
  const quoted = (value) => (typeof value === 'string' ? `'${value}'` : String(value));
  let sizes = [];

  const addOption = ({ name, node, value }) => {
    const description = docOf(node.getSourceFile(), node).summary;
    const target = unwrap(value);
    let fields = new Map();
    let initial = literalValue(target);
    let choices;
    if (ts.isObjectLiteralExpression(target)) {
      fields = new Map(entriesOf(target).map((entry) => [entry.name, unwrap(entry.value)]));
      if (fields.has('default')) {
        initial = literalValue(fields.get('default')) ?? fail(`the default of "${name}"`, target);
      }
      const type = fields.get('type');
      if (type !== undefined && !ts.isStringLiteral(type)) {
        choices = strings(type, `the choices of "${name}"`);
      }
    } else if (ts.isCallExpression(target) && target.expression.getText() === 'enumProp') {
      choices = strings(target.arguments[0], `the choices of "${name}"`);
      initial = literalValue(target.arguments[1]) ?? fail(`the default of "${name}"`, target);
    } else if (initial === undefined) {
      fail(`the option "${name}"`, target);
    }
    const attributeType =
      choices?.map(quoted).join(' | ') ??
      (initial === undefined
        ? (stringLiteralValue(fields.get('type')) ?? fail(`the type of "${name}"`, target))
        : typeof initial);
    if (name === 'size' && choices !== undefined) sizes = choices;
    const pair = fields.has('pairAttributes')
      ? strings(fields.get('pairAttributes'), `the attributes of "${name}"`)
      : [];
    const type = [
      attributeType,
      ...(fields.has('rich') ? ['ElementContent'] : []),
      ...(pair.length > 0 ? [`readonly [${attributeType}, ${attributeType}]`] : []),
      ...(initial === undefined ? ['undefined'] : []),
    ].join(' | ');
    const shared = {
      ...(description !== '' && { description }),
      ...(initial !== undefined && { default: quoted(initial) }),
    };
    const reflects = fields.get('reflect')?.kind === ts.SyntaxKind.TrueKeyword;
    const defaultProperty = stringLiteralValue(fields.get('defaultProperty'));
    const names = [
      stringLiteralValue(fields.get('attribute')) ??
        name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
      ...pair,
    ];
    for (const attribute of names) {
      attributes.push({
        name: attribute,
        type: { text: attributeType },
        ...shared,
        fieldName: defaultProperty ?? name,
      });
    }
    members.push({
      kind: 'field',
      name,
      type: { text: type },
      ...shared,
      ...(reflects && { reflects }),
    });
    if (defaultProperty !== undefined) {
      members.push({
        kind: 'field',
        name: defaultProperty,
        type: { text: type },
        description: `The \`${name}\` until it is changed, and after a form reset.`,
        ...('default' in shared && { default: shared.default }),
      });
    }
  };

  for (const entry of entriesOf(top.get('props'))) addOption(entry);
  for (const { name, node, value } of entriesOf(top.get('properties'))) {
    const initial = literalValue(value);
    if (!ts.isAsExpression(value) && initial === undefined) fail(`the type of "${name}"`, value);
    const description = docOf(node.getSourceFile(), node).summary;
    members.push({
      kind: 'field',
      name,
      type: { text: ts.isAsExpression(value) ? squash(value.type.getText()) : typeof initial },
      ...(description !== '' && { description }),
    });
  }
  const messages = top.get('messages');
  if (messages !== undefined) {
    const type = constants.get(messages.getText())?.type;
    if (type === undefined || type.typeArguments?.length !== 1) {
      fail('the messages, which have to be a constant typed `MessageSource<…>`,', messages);
    }
    members.push({
      kind: 'field',
      name: 'messages',
      type: { text: `Partial<${squash(type.typeArguments[0].getText())}> | undefined` },
      description: MESSAGES_NOTE,
    });
  }
  const text = (name, attribute, description) => {
    attributes.push({ name: attribute, type: { text: 'string' }, description, fieldName: name });
    members.push({ kind: 'field', name, type: { text: 'string | undefined' }, description });
  };
  if (literalValue(top.get('rootClass')) === true) {
    text('rootClass', 'root-class', 'Classes for the root the element renders.');
  }
  text('testId', 'test-id', 'The `data-testid` of the root the element renders.');
  for (const node of unwrap(top.get('tagAttributes'))?.elements ?? []) {
    const description = docOf(node.getSourceFile(), node).summary;
    attributes.push({
      name: stringLiteralValue(node) ?? fail('an attribute of the tag', node),
      type: { text: 'string' },
      ...(description !== '' && { description }),
    });
  }
  attributes.push({
    name: 'defer-hydration',
    type: { text: 'boolean' },
    description: 'Keeps the element inactive until the attribute is removed.',
  });
  members.push({
    kind: 'field',
    name: 'updateComplete',
    type: { text: 'Promise<void>' },
    description: 'Resolves after the pending render.',
    readonly: true,
  });

  const events = entriesOf(top.get('events')).map(({ name, node, value }) => {
    const description = docOf(node.getSourceFile(), node).summary;
    if (stringLiteralValue(value) === 'native') {
      const type = NATIVE_EVENTS[name] ?? fail(`the type of the native event "${name}"`, node);
      return { name, type: { text: type }, description: description || 'The native event.' };
    }
    if (!ts.isCallExpression(value) || value.expression.getText() !== 'eventType') {
      return fail(`the event "${name}"`, value);
    }
    const detail = value.typeArguments?.[0];
    const init = new Map(entriesOf(value.arguments[0]).map((entry) => [entry.name, entry.value]));
    const flag = (key, fallback) => `${key}: ${literalValue(init.get(key)) ?? fallback}`;
    return {
      name,
      type: { text: detail ? `CustomEvent<${squash(detail.getText())}>` : 'CustomEvent' },
      description: [flag('bubbles', true), flag('cancelable', false), flag('composed', true)].join(
        ', '
      ),
    };
  });
  return { attributes, events, members, sizes };
}

function membersOf(chain) {
  const byName = new Map();
  for (const cls of [...chain].reverse()) {
    for (const member of cls.members) {
      const isAccessor = ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member);
      const isField = ts.isPropertyDeclaration(member);
      if (!(isAccessor || isField) || !member.name) continue;
      if (hasModifier(member, ts.SyntaxKind.StaticKeyword)) continue;
      if (
        hasModifier(member, ts.SyntaxKind.PrivateKeyword) ||
        hasModifier(member, ts.SyntaxKind.ProtectedKeyword) ||
        ts.isPrivateIdentifier(member.name)
      ) {
        continue;
      }
      const name = member.name.getText();
      if (name.startsWith('_') || !ts.isIdentifier(member.name)) continue;
      const doc = docOf(member.getSourceFile(), member);
      if (doc.internal) continue;
      const entry = byName.get(name) ?? { name, getter: false, setter: false, type: undefined };
      if (ts.isGetAccessorDeclaration(member)) {
        entry.getter = true;
        if (member.type) entry.type = squash(member.type.getText());
      } else if (ts.isSetAccessorDeclaration(member)) {
        entry.setter = true;
        const param = member.parameters[0]?.type;
        if (param && entry.type === undefined) entry.type = squash(param.getText());
      } else {
        entry.getter = true;
        entry.setter = !hasModifier(member, ts.SyntaxKind.ReadonlyKeyword);
        if (member.type) entry.type = squash(member.type.getText());
        const initial = stringLiteralValue(member.initializer);
        if (initial !== undefined) entry.default = initial;
      }
      // The accessor pair of a derived class describes the member better than its base's.
      if (doc.summary !== '') entry.description = doc.summary;
      byName.set(name, entry);
    }
  }
  return [...byName.values()].map((entry) => {
    const member = { kind: 'field', name: entry.name };
    if (entry.type !== undefined) member.type = { text: entry.type };
    if (entry.description !== undefined) member.description = entry.description;
    if (entry.default !== undefined) member.default = entry.default;
    if (!entry.setter) member.readonly = true;
    if (entry.name === 'configuration') member.description = CONFIGURATION_NOTE;
    return member;
  });
}

function eventsOf(chain) {
  const events = new Map();
  const reported = new Set();
  for (const cls of chain) {
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        for (const name of VALUE_REPORTERS[n.expression.text] ?? []) reported.add(name);
      }
      if (
        ts.isNewExpression(n) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text === 'CustomEvent'
      ) {
        const name = stringLiteralValue(n.arguments?.[0]);
        if (name !== undefined && !events.has(name)) {
          const flags = { bubbles: false, cancelable: false, composed: false };
          const init = n.arguments?.[1];
          if (init !== undefined && ts.isObjectLiteralExpression(init)) {
            for (const property of init.properties) {
              if (
                ts.isPropertyAssignment(property) &&
                ts.isIdentifier(property.name) &&
                property.name.text in flags
              ) {
                flags[property.name.text] = property.initializer.kind === ts.SyntaxKind.TrueKeyword;
              }
            }
          }
          const detail = n.typeArguments?.[0];
          events.set(name, {
            name,
            type: { text: detail ? `CustomEvent<${squash(detail.getText())}>` : 'CustomEvent' },
            description: Object.entries(flags)
              .map(([key, value]) => `${key}: ${value}`)
              .join(', '),
          });
        }
      }
      n.forEachChild(visit);
    };
    visit(cls);
  }
  const values = Object.entries(VALUE_EVENTS)
    .filter(([name]) => reported.has(name))
    .reverse()
    .map(([name, description]) => ({ name, type: { text: NATIVE_EVENTS[name] }, description }));
  return [...values, ...events.values()];
}

function statesOf(chain) {
  const states = [];
  for (const cls of chain) {
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const callee = n.expression;
        const owner = callee.expression.getText();
        const writes =
          (callee.name.text === 'set' && /(^|\.)customStates$/.test(owner)) ||
          (callee.name.text === 'add' && /(^|\.)states$/.test(owner));
        const name = writes ? stringLiteralValue(n.arguments[0]) : undefined;
        if (name !== undefined && !states.includes(name)) states.push(name);
      }
      n.forEachChild(visit);
    };
    visit(cls);
  }
  return states;
}

function moduleLiterals(sf) {
  const texts = literalTexts(sf);
  const unique = (matches) => [...new Set(matches)];
  const all = texts.join('\n');
  return {
    cssProperties: unique([...all.matchAll(/var\((--[a-z][a-z0-9-]*)/g)].map((m) => m[1])),
    dataHooks: unique(
      [...all.matchAll(/\bdata-([a-z][a-z0-9-]*)/g)].map((m) => `data-${m[1]}`)
    ).filter((name) => name !== 'data-testid'),
  };
}

/** The string members of the union a type alias `name` declares, found in any source of the package. */
function literalUnion(aliases, name, seen = new Set()) {
  const alias = aliases.get(name);
  if (alias === undefined || seen.has(name)) return undefined;
  seen.add(name);
  const values = [];
  const collect = (type) => {
    if (ts.isUnionTypeNode(type)) return type.types.every(collect);
    if (ts.isParenthesizedTypeNode(type)) return collect(type.type);
    if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) {
      values.push(type.literal.text);
      return true;
    }
    if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
      const nested = literalUnion(aliases, type.typeName.text, seen);
      if (nested === undefined) return false;
      values.push(...nested);
      return true;
    }
    return false;
  };
  return collect(alias.type) ? values : undefined;
}

/** `size` values of the configuration interface a member of type `typeName` names, if any. */
function sizesOf(interfaces, aliases, typeName) {
  const iface = interfaces.get(typeName);
  if (iface === undefined) return [];
  for (const member of iface.members) {
    if (
      !ts.isPropertySignatureDeclaration(member) ||
      member.name.getText() !== 'size' ||
      !member.type
    ) {
      continue;
    }
    const type = member.type;
    if (ts.isTypeReferenceNode(type)) {
      return literalUnion(aliases, type.typeName.getText()) ?? [];
    }
    const inline = [];
    const collect = (t) =>
      ts.isUnionTypeNode(t)
        ? t.types.every(collect)
        : ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal)
          ? (inline.push(t.literal.text), true)
          : false;
    return collect(type) ? inline : [];
  }
  // Not its own member: an `extends Base` or `extends Omit<Base, …>` clause may bring it.
  for (const base of iface.heritageClauses?.flatMap((clause) => [...clause.types]) ?? []) {
    const name = base.typeName.getText();
    const target = name === 'Omit' ? base.typeArguments?.[0]?.getText() : name;
    const sizes = target === undefined ? [] : sizesOf(interfaces, aliases, target);
    if (sizes.length > 0) return sizes;
  }
  return [];
}

/**
 * Scan the sources of one package: `[{ path, elements: [...] }]`, modules sorted by path and
 * elements in registration order.
 *
 * @param {{ path: string, text: string }[]} sources
 * @param {{ path: string, text: string }[]} [baseSources] sources of a package whose element base
 *   classes `sources` extend
 */
export function scanElements(sources, baseSources = []) {
  const api = new API();
  try {
    const parse = ({ path, text }) => ({ path, sf: api.createSourceFile(path, text).sourceFile });
    return scanParsed(sources.map(parse), baseSources.map(parse));
  } finally {
    api.close();
  }
}

function scanParsed(parsed, parsedBases) {
  const interfaces = new Map();
  const aliases = new Map();
  /** Top-level constants of the package by name: the declarations, and what they are built from. */
  const constants = new Map(parsed.flatMap(({ sf }) => constantsOf(sf)));
  for (const { sf } of parsed) {
    for (const statement of sf.statements) {
      if (ts.isInterfaceDeclaration(statement)) interfaces.set(statement.name.text, statement);
      if (ts.isTypeAliasDeclaration(statement)) aliases.set(statement.name.text, statement);
    }
  }

  const classesOf = (sf) =>
    sf.statements
      .filter((statement) => ts.isClassDeclaration(statement) && statement.name)
      .map((statement) => [statement.name.text, statement]);
  const registering = parsed
    .map(({ path, sf }) => ({ path, sf, registrations: findRegistrations(sf) }))
    .filter(({ registrations }) => registrations.length > 0);
  const shared = registering.flatMap(({ sf }) => classesOf(sf));
  // Classes of another package, by name: their custom states and members are read.
  const external = new Map(parsedBases.flatMap(({ sf }) => classesOf(sf)));
  const formMembers = new Map([...external, ...parsed.flatMap(({ sf }) => classesOf(sf))]).get(
    FORM_MEMBERS
  );

  const modules = [];
  const seenTags = new Map();
  for (const { path, sf, registrations } of registering) {
    const classes = new Map([...shared, ...classesOf(sf)]);
    const literals = moduleLiterals(sf);
    // A module's own constant wins over one of the same name elsewhere.
    const local = new Map([...constants, ...constantsOf(sf)]);
    const elements = registrations.map(({ fnName, tag, className }) => {
      if (seenTags.has(tag)) {
        throw new Error(
          `gen-element-manifests: tag ${tag} is registered in ${seenTags.get(tag)} and ${path}.`
        );
      }
      seenTags.set(tag, path);
      const cls = classes.get(className);
      const chain = classChain(classes, cls);
      const object = declarationOf(chain, local, path);
      const declared = object && readDeclaration(object, local, path);
      const outer = external.get(superclassOf(chain.at(-1))?.name);
      const outerLinks = outer === undefined ? [] : [outer];
      const isForm = formMembers !== undefined && [...chain, ...outerLinks].some(isFormControl);
      const members = membersOf([...chain, ...outerLinks, ...(isForm ? [formMembers] : [])]).filter(
        ({ name }) => declared?.members.every((member) => member.name !== name) ?? true
      );
      const attributes =
        declared?.attributes ??
        observedAttributesOf(sf, chain).map((name) => ({ name, type: { text: 'string' } }));
      for (const [name, type] of isForm ? Object.entries(FORM_ATTRIBUTES) : []) {
        const index = attributes.findIndex((attribute) => attribute.name === name);
        if (index !== -1 && declared !== undefined) continue;
        const { description } = members.find((member) => member.name === name);
        const attribute = { name, type: { text: type }, description, fieldName: name };
        attributes.splice(index === -1 ? attributes.length : index, 1, attribute);
      }
      const base = chain
        .map((link) => superclassOf(link))
        .find((type) => type !== undefined && CONFIGURATION_BASES.has(type.name));
      const config = base?.type.typeArguments?.[CONFIGURATION_BASES.get(base.name)];
      const own = members.find((member) => member.name === 'configuration');
      if (config !== undefined && (own === undefined || /^Configuration\b/.test(own.type?.text))) {
        const type = { text: squash(config.getText()) };
        if (own !== undefined) own.type = type;
        else {
          members.unshift({
            kind: 'field',
            name: 'configuration',
            type,
            description: CONFIGURATION_NOTE,
          });
        }
      }
      const textBase = chain
        .map((link) => superclassOf(link))
        .find((type) => type !== undefined && MESSAGE_BASES.has(type.name));
      if (textBase !== undefined && !declared?.members.some(({ name }) => name === 'messages')) {
        const { index, initial } = MESSAGE_BASES.get(textBase.name);
        const argument = textBase.type.typeArguments?.[index];
        const type = {
          text: `Partial<${argument === undefined ? initial : squash(argument.getText())}> | undefined`,
        };
        const inherited = members.find((member) => member.name === 'messages');
        if (inherited === undefined) {
          members.push({ kind: 'field', name: 'messages', type, description: MESSAGES_NOTE });
        } else inherited.type = type;
      }
      const configType = members
        .find((member) => member.name === 'configuration')
        ?.type?.text.match(/^[A-Za-z_]\w*/)?.[0];
      return {
        path,
        className,
        tagName: tag,
        defineFunction: fnName,
        superclass:
          object === undefined || superclassOf(cls).name === FORM_BASE
            ? (superclassOf(cls)?.name.replace(/<[\s\S]*$/, '') ?? 'HTMLElement')
            : 'DeclaredElement',
        attributes,
        members: declared === undefined ? members : [...declared.members, ...members],
        events: declared?.events ?? eventsOf(chain),
        cssStates: statesOf(outer === undefined ? chain : [...chain, outer]),
        cssProperties: literals.cssProperties,
        // A tag such as `sb-data-list` is no attribute name.
        dataHooks: literals.dataHooks.filter((name) => !tag.endsWith(`-${name}`)),
        sizes:
          declared?.sizes ??
          (configType === undefined ? [] : sizesOf(interfaces, aliases, configType)),
      };
    });
    modules.push({ path, elements });
  }
  return modules;
}

// ── Output ───────────────────────────────────────────────────────────────────

/** A Custom Elements Manifest document for scanned `modules`. */
export function buildManifest(modules) {
  return {
    schemaVersion: '2.1.0',
    modules: modules.map(({ path, elements }) => ({
      kind: 'javascript-module',
      path,
      declarations: elements.map((element) => ({
        kind: 'class',
        customElement: true,
        name: element.className,
        tagName: element.tagName,
        description: `Default tag registered by \`${element.defineFunction}()\`. ${SUFFIX_NOTE}`,
        superclass: { name: element.superclass },
        attributes: element.attributes,
        members: element.members,
        events: element.events,
        slots: [],
        cssParts: [],
        cssProperties: element.cssProperties.map((name) => ({ name })),
        cssStates: element.cssStates.map((name) => ({ name })),
      })),
      exports: elements.map((element) => ({
        kind: 'custom-element-definition',
        name: element.tagName,
        declaration: { name: element.className },
      })),
    })),
  };
}

/** The web-types document for a manifest; `version` is stamped again by `prepack`. */
export function buildWebTypes(manifest, { name, version }) {
  const elements = manifest.modules.flatMap((module) =>
    module.declarations.map((declaration) => {
      const element = { name: declaration.tagName, description: declaration.description };
      if (declaration.attributes.length > 0) {
        element.attributes = declaration.attributes.map(
          ({ default: initial, description, name, type }) => ({
            name,
            ...(description !== undefined && { description }),
            ...(initial !== undefined && { default: initial }),
            value: { kind: type.text === 'boolean' ? 'no-value' : 'plain', type: type.text },
          })
        );
      }
      const js = {};
      const properties = declaration.members.map((member) => {
        const property = { name: member.name };
        if (member.description !== undefined) property.description = member.description;
        if (member.type !== undefined) property.type = member.type.text;
        if (member.readonly) property['read-only'] = true;
        return property;
      });
      if (properties.length > 0) js.properties = properties;
      if (declaration.events.length > 0) {
        js.events = declaration.events.map((event) => ({
          name: event.name,
          description: event.description,
          type: event.type.text,
        }));
      }
      if (Object.keys(js).length > 0) element.js = js;
      return element;
    })
  );
  return {
    $schema: 'https://json.schemastore.org/web-types',
    name,
    version,
    'js-types-syntax': 'typescript',
    'description-markup': 'markdown',
    contributions: { html: { elements } },
  };
}

const code = (names, wrap = (n) => n) =>
  names.length === 0 ? 'none' : names.map((name) => `\`${wrap(name)}\``).join(' ');

/**
 * The Markdown table stamped into a README: one row per element. `columns` picks the optional
 * ones: `events` for the dispatched event names, `sizes` for the `size` option values.
 */
export function buildStylingHooksTable(modules, { events = false, sizes = false } = {}) {
  const header = ['Tag', '`:state()`'];
  if (events) header.push('Events');
  header.push('`data-*`', 'Custom properties read');
  if (sizes) header.push('`size`');
  const rows = modules
    .flatMap((module) => module.elements)
    .sort((a, b) => (a.tagName < b.tagName ? -1 : 1))
    .map((element) => {
      const row = [`\`${element.tagName}\``, code(element.cssStates, (n) => `:state(${n})`)];
      if (events) row.push(code(element.events.map((event) => event.name)));
      row.push(code(element.dataHooks), code(element.cssProperties));
      if (sizes) row.push(code(element.sizes));
      return row;
    });
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cells) => `| ${cells.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
  // Blank lines around the table, as the formatter writes them next to an HTML comment.
  return [
    '',
    '',
    line(header),
    `| ${widths.map((w) => '-'.repeat(w)).join(' | ')} |`,
    ...rows.map(line),
    '',
    '',
  ].join('\n');
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** Every generated file's new text: `Map<repo-relative path, text>`. Pure apart from reading. */
export function renderElementManifests({ root }) {
  const out = new Map();
  const tables = new Map();
  for (const pkg of ELEMENT_PACKAGES) {
    const bases = pkg === 'view' ? [] : readPackageSources(root, 'view');
    const modules = scanElements(readPackageSources(root, pkg), bases);
    tables.set(pkg, modules);
    out.set(`packages/${pkg}/custom-elements.json`, json(buildManifest(modules)));
    const webTypesPath = `packages/${pkg}/web-types.json`;
    const previous = JSON.parse(readFileSync(join(root, webTypesPath), 'utf8'));
    const manifest = JSON.parse(readFileSync(join(root, `packages/${pkg}/package.json`), 'utf8'));
    out.set(
      webTypesPath,
      json(
        buildWebTypes(buildManifest(modules), { name: manifest.name, version: previous.version })
      )
    );
  }
  for (const { path, region, pkg, options } of README_TABLES) {
    const readme = readFileSync(join(root, path), 'utf8');
    const table = buildStylingHooksTable(tables.get(pkg), options);
    out.set(path, stampRegions(readme, { [region]: table }, path));
  }
  return out;
}

/** Write the manifests and the README table; the `check:generated` step compares the result. */
export function generateElementManifests({ root }) {
  for (const [path, text] of renderElementManifests({ root })) {
    writeFileSync(join(root, path), text);
  }
}

if (isEntryPoint(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  generateElementManifests({ root });
  console.log('gen-element-manifests: wrote the element manifests and the ui styling-hooks table');
}
