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
// alone, so no type information is needed. The root workspace's `typescript` is version 7, which
// has no JavaScript compiler API, so the parser comes from `@typescript/typescript6` (a root dev
// dependency, the same package `packages/local-first` uses for its export guard). A syntax tree was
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
//   - `static observedAttributes` (a getter or a property whose value is an array of string
//     literals): the attributes. A class that does not declare one inherits its same-file base's.
//   - public instance accessors and fields, not `_`-prefixed and not tagged `@internal`: the
//     properties. A getter without a setter is `readonly`. A class that extends one of the
//     `CONFIGURATION_BASES` (`FormAssociatedElement<Config, …>`, `TemplateElement<Config>`) without
//     its own `configuration` gets one typed `Config`. A base class in another file is followed when
//     that file registers an element too (`GridElement`, which `sb-table` shares).
//   - `new CustomEvent('name', { bubbles, cancelable, composed })` in the class: the events.
//   - `customStates.set('name', …)` or `states.add('name')` in the class: `cssStates`.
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
  ['FormAssociatedElement', 0],
  ['GridElement', 2],
  ['TemplateElement', 0],
]);

/** Load the TypeScript 6 parser (see the header for why it is not the root `typescript`). */
export async function loadTypeScript() {
  try {
    return (await import('@typescript/typescript6')).default;
  } catch (cause) {
    throw new Error(
      'gen-element-manifests: cannot load `@typescript/typescript6` (a root dev dependency). ' +
        'Run `pnpm install` at the repository root.',
      { cause }
    );
  }
}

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
function docOf(ts, sf, node) {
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

const hasModifier = (ts, node, kind) => (node.modifiers ?? []).some((m) => m.kind === kind);

function stringLiteralValue(ts, node) {
  return node !== undefined &&
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : undefined;
}

/** Every string-ish literal text under `node` (string, template head, middle, tail). */
function literalTexts(ts, node) {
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
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

/** The tag a `defineElement(tagExpr, …)` call registers, with the default prefix. */
function evaluateTag(ts, expression, fn, path) {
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
      const name = stringLiteralValue(ts, init.arguments[0]);
      if (name !== undefined) return `${DEFAULT_PREFIX}-${name}`;
    }
    return undefined;
  };
  const parameter = (name) =>
    fn.parameters.find((p) => ts.isIdentifier(p.name) && p.name.text === name);

  const literal = stringLiteralValue(ts, expression);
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
function findRegistrations(ts, sf) {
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
          tag: evaluateTag(ts, n.arguments[0], statement, sf.fileName),
          className: n.arguments[1].text,
        });
      }
      ts.forEachChild(n, visit);
    };
    visit(statement.body);
  }
  return found;
}

/** `[derived, …bases]` of a class through the `extends` clauses that name one of `classes`. */
function classChain(ts, classes, cls) {
  const chain = [];
  let current = cls;
  while (current !== undefined && !chain.includes(current)) {
    chain.push(current);
    const base = current.heritageClauses?.find(
      (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword
    )?.types[0]?.expression;
    current = base !== undefined && ts.isIdentifier(base) ? classes.get(base.text) : undefined;
  }
  return chain;
}

function superclassOf(ts, cls) {
  const type = cls.heritageClauses?.find((c) => c.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
  return type === undefined ? undefined : { name: type.expression.getText(), type };
}

function stringArray(ts, node) {
  if (node === undefined) return undefined;
  const target =
    ts.isAsExpression(node) || ts.isSatisfiesExpression?.(node) ? node.expression : node;
  if (!ts.isArrayLiteralExpression(target)) return undefined;
  const values = target.elements.map((e) => stringLiteralValue(ts, e));
  return values.every((v) => v !== undefined) ? values : undefined;
}

function observedAttributesOf(ts, sf, chain) {
  for (const cls of chain) {
    for (const member of cls.members) {
      if (
        !member.name ||
        !hasModifier(ts, member, ts.SyntaxKind.StaticKeyword) ||
        member.name.getText() !== 'observedAttributes'
      ) {
        continue;
      }
      let node;
      if (ts.isGetAccessor(member)) {
        const ret = member.body?.statements.find(ts.isReturnStatement);
        node = ret?.expression;
      } else if (ts.isPropertyDeclaration(member)) {
        node = member.initializer;
      }
      const values = stringArray(ts, node);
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

function membersOf(ts, chain) {
  const byName = new Map();
  for (const cls of [...chain].reverse()) {
    for (const member of cls.members) {
      const isAccessor = ts.isGetAccessor(member) || ts.isSetAccessor(member);
      const isField = ts.isPropertyDeclaration(member);
      if (!(isAccessor || isField) || !member.name) continue;
      if (hasModifier(ts, member, ts.SyntaxKind.StaticKeyword)) continue;
      if (
        hasModifier(ts, member, ts.SyntaxKind.PrivateKeyword) ||
        hasModifier(ts, member, ts.SyntaxKind.ProtectedKeyword) ||
        ts.isPrivateIdentifier(member.name)
      ) {
        continue;
      }
      const name = member.name.getText();
      if (name.startsWith('_') || !ts.isIdentifier(member.name)) continue;
      const doc = docOf(ts, member.getSourceFile(), member);
      if (doc.internal) continue;
      const entry = byName.get(name) ?? { name, getter: false, setter: false, type: undefined };
      if (ts.isGetAccessor(member)) {
        entry.getter = true;
        if (member.type) entry.type = squash(member.type.getText());
      } else if (ts.isSetAccessor(member)) {
        entry.setter = true;
        const param = member.parameters[0]?.type;
        if (param && entry.type === undefined) entry.type = squash(param.getText());
      } else {
        entry.getter = true;
        entry.setter = !hasModifier(ts, member, ts.SyntaxKind.ReadonlyKeyword);
        if (member.type) entry.type = squash(member.type.getText());
        // `initialProperty(this, 'align', 'center')` names the default last.
        const { initializer } = member;
        const initial = stringLiteralValue(
          ts,
          initializer && ts.isCallExpression(initializer)
            ? initializer.arguments.at(-1)
            : initializer
        );
        if (initial !== undefined) entry.default = initial;
      }
      if (doc.summary !== '' && entry.description === undefined) entry.description = doc.summary;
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

function eventsOf(ts, chain) {
  const events = new Map();
  for (const cls of chain) {
    const visit = (n) => {
      if (
        ts.isNewExpression(n) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text === 'CustomEvent'
      ) {
        const name = stringLiteralValue(ts, n.arguments?.[0]);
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
      ts.forEachChild(n, visit);
    };
    visit(cls);
  }
  return [...events.values()];
}

function statesOf(ts, chain) {
  const states = [];
  for (const cls of chain) {
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const callee = n.expression;
        const owner = callee.expression.getText();
        const writes =
          (callee.name.text === 'set' && /(^|\.)customStates$/.test(owner)) ||
          (callee.name.text === 'add' && /(^|\.)states$/.test(owner));
        const name = writes ? stringLiteralValue(ts, n.arguments[0]) : undefined;
        if (name !== undefined && !states.includes(name)) states.push(name);
      }
      ts.forEachChild(n, visit);
    };
    visit(cls);
  }
  return states;
}

function moduleLiterals(ts, sf) {
  const texts = literalTexts(ts, sf);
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
function literalUnion(ts, aliases, name, seen = new Set()) {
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
      const nested = literalUnion(ts, aliases, type.typeName.text, seen);
      if (nested === undefined) return false;
      values.push(...nested);
      return true;
    }
    return false;
  };
  return collect(alias.type) ? values : undefined;
}

/** `size` values of the configuration interface a member of type `typeName` names, if any. */
function sizesOf(ts, interfaces, aliases, typeName) {
  const iface = interfaces.get(typeName);
  if (iface === undefined) return [];
  for (const member of iface.members) {
    if (!ts.isPropertySignature(member) || member.name.getText() !== 'size' || !member.type) {
      continue;
    }
    const type = member.type;
    if (ts.isTypeReferenceNode(type)) {
      return literalUnion(ts, aliases, type.typeName.getText()) ?? [];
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
    const name = base.expression.getText();
    const target = name === 'Omit' ? base.typeArguments?.[0]?.getText() : name;
    const sizes = target === undefined ? [] : sizesOf(ts, interfaces, aliases, target);
    if (sizes.length > 0) return sizes;
  }
  return [];
}

/**
 * Scan the sources of one package: `[{ path, elements: [...] }]`, modules sorted by path and
 * elements in registration order.
 *
 * @param {typeof import('@typescript/typescript6')} ts
 * @param {{ path: string, text: string }[]} sources
 */
export function scanElements(ts, sources) {
  const parsed = sources.map(({ path, text }) => ({
    path,
    sf: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS),
  }));
  const interfaces = new Map();
  const aliases = new Map();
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
    .map(({ path, sf }) => ({ path, sf, registrations: findRegistrations(ts, sf) }))
    .filter(({ registrations }) => registrations.length > 0);
  const shared = registering.flatMap(({ sf }) => classesOf(sf));

  const modules = [];
  const seenTags = new Map();
  for (const { path, sf, registrations } of registering) {
    const classes = new Map([...shared, ...classesOf(sf)]);
    const literals = moduleLiterals(ts, sf);
    const elements = registrations.map(({ fnName, tag, className }) => {
      if (seenTags.has(tag)) {
        throw new Error(
          `gen-element-manifests: tag ${tag} is registered in ${seenTags.get(tag)} and ${path}.`
        );
      }
      seenTags.set(tag, path);
      const cls = classes.get(className);
      const chain = classChain(ts, classes, cls);
      const members = membersOf(ts, chain);
      const base = chain
        .map((link) => superclassOf(ts, link))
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
      const configType = members
        .find((member) => member.name === 'configuration')
        ?.type?.text.match(/^[A-Za-z_]\w*/)?.[0];
      return {
        path,
        className,
        tagName: tag,
        defineFunction: fnName,
        superclass: superclassOf(ts, cls)?.name.replace(/<[\s\S]*$/, '') ?? 'HTMLElement',
        attributes: observedAttributesOf(ts, sf, chain),
        members,
        events: eventsOf(ts, chain),
        cssStates: statesOf(ts, chain),
        cssProperties: literals.cssProperties,
        // A tag such as `sb-data-list` is no attribute name.
        dataHooks: literals.dataHooks.filter((name) => !tag.endsWith(`-${name}`)),
        sizes: configType === undefined ? [] : sizesOf(ts, interfaces, aliases, configType),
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
        attributes: element.attributes.map((name) => ({ name, type: { text: 'string' } })),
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
        element.attributes = declaration.attributes.map((attribute) => ({
          name: attribute.name,
          value: { kind: 'plain', type: attribute.type.text },
        }));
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
export async function renderElementManifests({ root }) {
  const ts = await loadTypeScript();
  const out = new Map();
  const tables = new Map();
  for (const pkg of ELEMENT_PACKAGES) {
    const modules = scanElements(ts, readPackageSources(root, pkg));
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
export async function generateElementManifests({ root }) {
  for (const [path, text] of await renderElementManifests({ root })) {
    writeFileSync(join(root, path), text);
  }
}

if (isEntryPoint(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  await generateElementManifests({ root });
  console.log('gen-element-manifests: wrote the element manifests and the ui styling-hooks table');
}
