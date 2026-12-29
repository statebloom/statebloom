#!/usr/bin/env node
// scripts/statebloom-guards/component-contract.mjs — every published element keeps the component
// contract (adrs/0041-component-contract.md).
//
// Usage: node scripts/statebloom-guards/component-contract.mjs [--root <dir>]   (pnpm run check:component-contract)
// Exit: 0 clean; 1 a violation, each printed with its remedy; 2 the guard could not run.
//
// Reads the committed packages/{view,ui}/custom-elements.json, the sources they were generated from,
// the ADR, scripts/component-contract.json and the files of the conformance page in
// scripts/element-conformance/. Nothing is built and no browser is started.
//
// The ADR is the source of the vocabulary. component-contract.json is its two interface tables with
// the shorthands written out, plus what the tables leave out, each with a reason; the guard reads the
// tables again and fails when the two differ.
//
// Rules, and the name an exception in component-contract.json gives each:
//   attributes        an element has an attribute of its own, unless the ADR's table gives it none
//   events            an event the source fires is in the manifest, and the reverse, per module
//   on-property       no attribute or property starts with `on`
//   html-member       no name of an `HTMLElement` member or global attribute is used with another meaning
//   boolean-default   a boolean is false by default
//   property          an attribute has a property
//   vocabulary        an element of the ADR's tables has the names of its row and no others; any other
//                     element spells its names as the ADR does and brings back none it retired
//   reflects          code writes an element's own attribute only when HTML reflects one of that name
//   invalid-value     an element that is not declared reads each attribute, but a boolean, through a
//                     parser that reports a value it cannot use, or takes any text there
// and, for the conformance page, a row and markup for every element, in both forms where the ADR gives
// two, and no property set there that the ADR gives an attribute.
//
// The last three are read from the source of a module that registers elements and of what it imports,
// up to another such module. Events are read a second time, apart from the manifest generator:
// `emit('…')`, `new CustomEvent('…')` and the value reporters. The generator reads a class body alone,
// so an event a helper fires is missing from the manifest, which this finds. An attribute is written by
// `reflectAttribute(this, '…'`, `this.setAttribute('…'`, `this.toggleAttribute('…'` and an option with
// `reflect: true`. A declared element reports its invalid values itself (`parseOption`); the others
// call `choiceValue` or `numberValue` (`invalid-value.ts`) with the attribute's name.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as url from 'node:url';
import { blankComments } from '../lib/blank-js-comments.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { parseOptions, REPO_ROOT, rootFrom, runGuard, UsageError } from './lib.mjs';

const PACKAGES = ['view', 'ui'];
const ADR = 'adrs/0041-component-contract.md';
const DATA = 'scripts/component-contract.json';
const PAGE = 'scripts/element-conformance/page.html';
const ROWS = 'scripts/element-conformance/rows.mjs';
const PROPERTIES = 'scripts/element-conformance/properties.mjs';

/** Attributes HTML gives every element, besides `aria-*`. */
const GLOBAL_ATTRIBUTES = new Set(
  (
    'accesskey autocapitalize autocorrect autofocus class contenteditable dir draggable enterkeyhint ' +
    'hidden id inert inputmode is lang nonce popover role slot spellcheck style tabindex title ' +
    'translate writingsuggestions'
  ).split(' ')
);
const NUMBER_WORDS = [
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
];

const camel = (name) => name.replaceAll(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
const quoted = (text) => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
const sorted = (names = []) => [...names].sort();
const same = (a, b) => sorted(a).join() === sorted(b).join();

/**
 * The names in one table cell. Every word of it has to be understood, so that a new way of writing a
 * row fails here rather than passing unread.
 */
function cellNames(text, where) {
  const rest = text
    .replaceAll(/`[^`]+`/g, '')
    .replaceAll(/\b(?:and|native)\b|[,;()]/g, '')
    .trim();
  if (rest !== '')
    throw new UsageError(`${ADR}: ${where} says "${rest}", which the guard cannot read`);
  return quoted(text);
}

/** The interface tables of the ADR, shorthands written out: `{ fieldAttributes, elements, counts }`. */
export function readAdrTables(markdown, notGrid) {
  const fields = /"Field attributes" are([\s\S]*?); an element/.exec(markdown)?.[1];
  if (fields === undefined)
    throw new UsageError(`${ADR} no longer says what "field attributes" are`);
  const fieldAttributes = quoted(fields);
  const elements = {};
  /** Events a cell only counts ("the seven it declares today"): tag to number. */
  const counts = {};
  let header;
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('|')) {
      header = undefined;
      continue;
    }
    const cells = line
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.replaceAll('**', '').trim());
    if (cells[0] === 'Element' && cells.includes('Properties only')) {
      header = cells;
      continue;
    }
    if (header === undefined || /^-+$/.test(cells[0])) continue;
    const cell = (name) => cells[header.indexOf(name)] ?? '';
    const tag = quoted(cells[0])[0];
    const grid = (column, key) =>
      (elements['sb-table']?.[key] ?? []).filter((name) => !notGrid[key].includes(name));

    const attributes = cell('Attributes')
      .split(';')
      .flatMap((segment) => {
        const part = segment.trim();
        const field = /^field attributes(?: without (.*))?$/.exec(part);
        if (field) {
          const without = cellNames(field[1] ?? '', `the attributes of ${tag}`);
          return fieldAttributes.filter((name) => !without.includes(name));
        }
        const gridOf = /^(.*) and the grid attributes of `sb-table`$/.exec(part);
        if (gridOf) {
          return [
            ...cellNames(gridOf[1], `the attributes of ${tag}`),
            ...grid('Attributes', 'attributes'),
          ];
        }
        return cellNames(part, `the attributes of ${tag}`);
      });
    const properties =
      cell('Properties only') === 'the grid properties of `sb-table`'
        ? grid('Properties only', 'properties')
        : cell('Properties only')
            .split(';')
            // "rich `message`" is a property of an attribute the row already lists.
            .filter((segment) => !segment.trim().startsWith('rich '))
            .flatMap((segment) => cellNames(segment, `the properties of ${tag}`));
    const counted = /^the (\w+) (?:it declares|they declare) today$/.exec(cell('Events'));
    if (counted) counts[tag] = NUMBER_WORDS.indexOf(counted[1]) + 1;
    const authored = cell('Authored control');
    elements[tag] = {
      attributes,
      properties,
      events: counted ? undefined : cellNames(cell('Events'), `the events of ${tag}`),
      authored: authored !== '' && !authored.startsWith('('),
      native: cell('Events').startsWith('native ') ? quoted(cell('Events')) : [],
    };
  }
  if (Object.keys(elements).length === 0) throw new UsageError(`${ADR} has no interface table`);
  return { fieldAttributes, elements, counts };
}

/** Where scripts/component-contract.json differs from the ADR. */
export function driftProblems(contract, markdown) {
  const adr = readAdrTables(markdown, contract.notGrid);
  const problems = [];
  const differs = (what, data, source) => {
    if (same(data, source)) return;
    const list = (names) => (names.length === 0 ? 'none' : names.join(', '));
    problems.push(
      `${DATA} differs from the ADR in ${what}: it has ${list(sorted(data))}; ${ADR} has ${list(sorted(source))}. The ADR is the source.`
    );
  };
  differs('the field attributes', contract.fieldAttributes, adr.fieldAttributes);
  differs('the elements', Object.keys(contract.elements), Object.keys(adr.elements));
  for (const [tag, source] of Object.entries(adr.elements)) {
    const data = contract.elements[tag];
    if (data === undefined) continue;
    differs(`the attributes of ${tag}`, data.attributes ?? [], source.attributes);
    differs(`the properties of ${tag}`, data.properties ?? [], source.properties);
    if (source.events !== undefined)
      differs(`the events of ${tag}`, data.events ?? [], source.events);
    else if ((data.events ?? []).length !== adr.counts[tag]) {
      problems.push(
        `${DATA} lists ${(data.events ?? []).length} events for ${tag}; ${ADR} says there are ${adr.counts[tag]}.`
      );
    }
    differs(`the native events of ${tag}`, data.native ?? [], source.native);
    if ((data.authored ?? false) !== source.authored) {
      problems.push(
        `${DATA} and ${ADR} disagree about whether ${tag} takes an authored control. The ADR is the source.`
      );
    }
  }
  return problems;
}

/**
 * The problems of every rule over `modules`, the manifest modules of the packages, each
 * `{ path, fired, declarations }` with `fired` the event names its source fires.
 *
 * @param {Set<string>} htmlMembers the members of `HTMLElement`
 */
export function contractProblems({ contract, htmlMembers, modules }) {
  const problems = [];
  const used = new Set();
  const report = (tag, rule, name, message) => {
    const index = contract.exceptions.findIndex(
      (entry) => entry.element === tag && entry.rule === rule && entry.name === name
    );
    if (index === -1) problems.push(`<${tag}> [${rule}] ${message}`);
    else used.add(index);
  };
  const propertyOf = (attribute) => contract.propertyNames.names[attribute] ?? camel(attribute);
  const sameMeaning = new Set(contract.htmlMembersWithTheSameMeaning.names);
  const retired = new Set(contract.retiredNames.names);
  const attributeOnly = new Set(
    contract.additions.flatMap((entry) => (entry.reason?.trim() ? (entry.attributeOnly ?? []) : []))
  );
  const shipped = new Set();
  const reflected = new Set(contract.reflected.names);
  /** `tag name` pairs of `anyValue` that an element has. */
  const anyUsed = new Set();
  const takesAnyText = (tag, name) =>
    contract.anyValue.some(
      (entry) => entry.reason?.trim() && entry.elements.includes(tag) && entry.names.includes(name)
    );

  for (const {
    declarations,
    fired,
    path: modulePath,
    validated = new Set(),
    written = new Set(),
  } of modules) {
    const declared = new Set();
    for (const element of declarations) {
      const tag = element.tagName;
      shipped.add(tag);
      const attributes = element.attributes ?? [];
      const members = (element.members ?? []).filter((member) => member.kind === 'field');
      const events = (element.events ?? []).map((event) => event.name);
      for (const event of events) {
        // A native event of the row, such as a button's `click`, is the browser's to fire.
        if (!contract.elements[tag]?.native?.includes(event)) declared.add(event);
      }
      const memberNames = new Set(members.map((member) => member.name));
      const formAssociated = memberNames.has('validity');
      const additions = contract.additions.filter(
        (entry) =>
          (entry.element === undefined || entry.element === tag) &&
          (entry.when !== 'formAssociated' || formAssociated)
      );
      const added = (key) => additions.flatMap((entry) => entry[key] ?? []);
      const everywhere = new Set(
        contract.additions
          .filter((entry) => entry.element === undefined && entry.when === undefined)
          .flatMap((entry) => entry.attributes ?? [])
      );
      const row = contract.elements[tag];

      if (
        attributes.every(({ name }) => everywhere.has(name)) &&
        (row === undefined || (row.attributes ?? []).length > 0)
      ) {
        report(
          tag,
          'attributes',
          undefined,
          'has no attribute of its own, so HTML cannot set it up.'
        );
      }

      for (const [kind, { name, type, default: initial }] of [
        ...attributes.map((entry) => ['attribute', entry]),
        ...members.map((entry) => ['property', entry]),
      ]) {
        if (/^on./.test(name)) {
          report(
            tag,
            'on-property',
            name,
            `has the ${kind} \`${name}\`. Fire an event, or name a function for what it does.`
          );
        }
        const reused =
          kind === 'attribute'
            ? GLOBAL_ATTRIBUTES.has(name) || name.startsWith('aria-')
            : htmlMembers.has(name);
        if (reused && !sameMeaning.has(name)) {
          report(
            tag,
            'html-member',
            name,
            `has the ${kind} \`${name}\`, which every HTML element already has. Use another name.`
          );
        }
        if (type?.text === 'boolean' && initial === 'true') {
          report(
            tag,
            'boolean-default',
            name,
            `has \`${name}\` on by default. Name the option for its opposite.`
          );
        }
        if (
          kind === 'attribute' &&
          !attributeOnly.has(name) &&
          !memberNames.has(propertyOf(name))
        ) {
          report(
            tag,
            'property',
            name,
            `has the attribute \`${name}\` and no property \`${propertyOf(name)}\`, so code cannot set it as HTML can.`
          );
        }
        if (retired.has(name)) {
          report(tag, 'vocabulary', name, `has the ${kind} \`${name}\`, a name ADR-0041 took out.`);
        }
      }

      for (const { name, type } of attributes) {
        if (written.has(name) && !reflected.has(name)) {
          report(
            tag,
            'reflects',
            name,
            `${modulePath} writes the attribute \`${name}\`, which HTML does not reflect. Keep the value in a field, and show state with \`:state()\`.`
          );
        }
        // A boolean takes any value, and a declared element (a row of the ADR) reports by itself.
        if (row !== undefined || type?.text === 'boolean') continue;
        if (takesAnyText(tag, name)) anyUsed.add(`${tag} ${name}`);
        else if (!validated.has(name)) {
          report(
            tag,
            'invalid-value',
            name,
            `has the attribute \`${name}\`, and ${modulePath} reports no invalid value of it. Read it with a parser of invalid-value.ts, or list it under \`anyValue\` when any text is valid.`
          );
        }
      }

      const names = attributes.map(({ name }) => name);
      if (row === undefined) {
        for (const name of names) {
          if (!/^[a-z]+(?:-[a-z]+)*$/.test(name)) {
            report(
              tag,
              'vocabulary',
              name,
              `spells the attribute \`${name}\` otherwise than kebab-case.`
            );
          }
        }
        for (const name of memberNames) {
          if (!/^[a-z][A-Za-z0-9]*$/.test(name)) {
            report(
              tag,
              'vocabulary',
              name,
              `spells the property \`${name}\` otherwise than camelCase.`
            );
          }
        }
        for (const name of events) {
          if (!/^(?:input|change|click|[a-z]+(?:-[a-z]+)+)$/.test(name)) {
            report(
              tag,
              'vocabulary',
              name,
              `fires \`${name}\`. Only native events go without a hyphen.`
            );
          }
        }
        continue;
      }

      const unknown = (kind, name) =>
        report(
          tag,
          'vocabulary',
          name,
          `has the ${kind} \`${name}\`, which its row in ${ADR} does not list.`
        );
      const missing = (kind, name) =>
        report(
          tag,
          'vocabulary',
          name,
          `lacks the ${kind} \`${name}\`, which its row in ${ADR} lists.`
        );
      const rowAttributes = row.attributes ?? [];
      const rowProperties = [...rowAttributes.map(propertyOf), ...(row.properties ?? [])];
      const properties = new Set([...rowProperties, ...added('properties')]);
      // ADR-0041: a control with `value` or `checked` also has the default of it.
      for (const name of ['value', 'checked']) {
        if (properties.has(name)) properties.add(camel(`default-${name}`));
      }
      const allowed = new Set([...rowAttributes, ...added('attributes')]);
      for (const name of names) if (!allowed.has(name)) unknown('attribute', name);
      for (const name of memberNames) if (!properties.has(name)) unknown('property', name);
      for (const name of events) if (!(row.events ?? []).includes(name)) unknown('event', name);
      for (const name of rowAttributes) if (!names.includes(name)) missing('attribute', name);
      for (const name of new Set(rowProperties))
        if (!memberNames.has(name)) missing('property', name);
      for (const name of row.events ?? []) if (!events.includes(name)) missing('event', name);
    }

    const subject = declarations[0]?.tagName;
    for (const name of fired) {
      if (!declared.has(name)) {
        report(
          subject,
          'events',
          name,
          `${modulePath} fires \`${name}\`, which the manifest does not declare. Declare it, or fire it in the class body.`
        );
      }
    }
    for (const name of declared) {
      if (!fired.has(name)) {
        report(
          subject,
          'events',
          name,
          `the manifest declares \`${name}\`, which ${modulePath} never fires.`
        );
      }
    }
  }

  for (const tag of Object.keys(contract.elements)) {
    if (!shipped.has(tag))
      problems.push(`${ADR} has a row for <${tag}>, which neither manifest lists.`);
  }
  for (const { elements, names, reason } of contract.anyValue) {
    if (!reason?.trim())
      problems.push(`${DATA}: \`anyValue\` ${names.join(', ')} needs a \`reason\`.`);
    for (const tag of elements) {
      for (const name of names) {
        if (reason?.trim() && !anyUsed.has(`${tag} ${name}`)) {
          problems.push(
            `${DATA}: \`anyValue\` \`${name}\` of <${tag}> matches nothing. Remove it.`
          );
        }
      }
    }
  }
  for (const [index, { element, name, reason, rule }] of contract.exceptions.entries()) {
    const which = `${DATA}: the exception for <${element}> [${rule}]${name === undefined ? '' : ` \`${name}\``}`;
    if (!reason?.trim()) problems.push(`${which} needs a \`reason\`.`);
    if (!used.has(index)) problems.push(`${which} matches nothing. Remove it.`);
  }
  return problems;
}

/** Whether every element is on the conformance page, in each of its forms. */
export function pageProblems({ contract, html, properties, rows, tags }) {
  const problems = [];
  const sections = new Map(
    [...html.matchAll(/<section id="([^"]+)">([\s\S]*?)<\/section>/g)].map((match) => [
      match[1],
      match[2],
    ])
  );
  const seen = new Set();
  for (const { at, form, tag } of rows) {
    const id = at ?? `${tag}:${form}`;
    seen.add(`${tag}:${form}`);
    if (!tags.has(tag)) problems.push(`${ROWS} has a row for <${tag}>, which is not shipped.`);
    if (!new RegExp(`<${tag}[\\s>]`).test(sections.get(id) ?? '')) {
      problems.push(`${PAGE} needs a <section id="${id}"> with a <${tag}> in it.`);
    }
  }
  for (const tag of tags) {
    const forms = contract.elements[tag]?.authored ? ['attributes', 'authored'] : ['attributes'];
    for (const form of forms) {
      if (!seen.has(`${tag}:${form}`)) {
        problems.push(
          `<${tag}> has no conformance row for its ${form === 'authored' ? 'authored' : 'attribute'} form. Add it to ${ROWS} and its markup to ${PAGE}.`
        );
      }
    }
  }
  for (const [id, values] of Object.entries(properties)) {
    const tag = id.slice(0, id.indexOf(':'));
    const allowed = contract.elements[tag]?.properties ?? [];
    for (const name of Object.keys(values)) {
      if (!allowed.includes(name)) {
        problems.push(
          `${PROPERTIES} sets \`${name}\` on <${tag}>, which ${ADR} does not list as properties only. Set it in HTML.`
        );
      }
    }
  }
  return problems;
}

/** The event names the code of one module fires. */
export function firedEvents(code) {
  const text = blankComments(code);
  const events = new Set();
  for (const [, name] of text.matchAll(/\.emit\(\s*'([^']+)'/g)) events.add(name);
  for (const [, name] of text.matchAll(/\bnew CustomEvent(?:<[^(]*>)?\(\s*'([^']+)'/g)) {
    events.add(name);
  }
  for (const [, kind] of text.matchAll(/\breport(Input|Change|Choice)\(/g)) {
    if (kind !== 'Change') events.add('input');
    if (kind !== 'Input') events.add('change');
  }
  return events;
}

/** The attribute names the code of one module writes to its host, or declares as reflected. */
export function writtenAttributes(code) {
  const text = blankComments(code);
  const names = new Set();
  for (const [, name] of text.matchAll(
    /\b(?:reflectAttribute\(\s*this,|this\.(?:set|toggle)Attribute\()\s*'([^']+)'/g
  )) {
    names.add(name);
  }
  for (const { index } of text.matchAll(/\breflect:\s*true\b/g)) {
    // Back to the brace that opens the declaration, past any braces inside it.
    let open = index;
    for (let depth = 0; --open >= 0;) {
      if (text[open] === '}') depth += 1;
      else if (text[open] === '{' && depth-- === 0) break;
    }
    const key = /(?:'([^']+)'|(\w+))\s*:\s*$/.exec(text.slice(0, Math.max(open, 0)));
    if (key === null) throw new UsageError('cannot read which option `reflect: true` belongs to');
    const own = /\battribute:\s*'([^']+)'/.exec(text.slice(open, index))?.[1];
    names.add(own ?? key[1] ?? key[2].replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
  }
  return names;
}

/** The attribute names whose value the code of one module reports when it cannot use it. */
export function validatedAttributes(code) {
  const text = blankComments(code);
  return new Set(
    [...text.matchAll(/\b(?:choice|number)Value\(\s*(?:this|host),\s*'([^']+)'/g)].map(
      (match) => match[1]
    )
  );
}

/**
 * The events fired, attributes written and values validated by the module at `entry` and by what it
 * imports from its package, up to another module in `registering`, whose own they are.
 */
function behaviorBehind(packageDir, entry, registering) {
  const fired = new Set();
  const validated = new Set();
  const written = new Set();
  const seen = new Set();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file) || (file !== entry && registering.has(file))) continue;
    seen.add(file);
    // The reporters themselves: their callers are what fires.
    if (file === 'src/forms/value-events.ts') continue;
    const code = blankComments(readFileSync(path.join(packageDir, file), 'utf8'));
    for (const name of firedEvents(code)) fired.add(name);
    for (const name of validatedAttributes(code)) validated.add(name);
    for (const name of writtenAttributes(code)) written.add(name);
    const imports =
      /^(?:import|export)\s(?!type\s)[^;]*?from\s+'(\.[^']*)\.js'|^import\s+'(\.[^']*)\.js'/gm;
    for (const [, from, bare] of code.matchAll(imports)) {
      queue.push(path.posix.join(path.posix.dirname(file), `${from ?? bare}.ts`));
    }
  }
  return { fired, validated, written };
}

function readJson(root, file) {
  const full = path.join(root, file);
  if (!existsSync(full)) throw new UsageError(`${file} does not exist under ${root}`);
  return JSON.parse(readFileSync(full, 'utf8'));
}

/** The manifest modules of both packages, each with what its source does. */
export function readModules(root) {
  return PACKAGES.flatMap((pkg) => {
    const packageDir = path.join(root, 'packages', pkg);
    const { modules } = readJson(root, `packages/${pkg}/custom-elements.json`);
    const registering = new Set(modules.map((module) => module.path));
    return modules.map((module) => ({
      path: `packages/${pkg}/${module.path}`,
      declarations: module.declarations,
      ...behaviorBehind(packageDir, module.path, registering),
    }));
  });
}

/** The members `HTMLElement` has in the DOM library of the repository's TypeScript. */
export async function htmlElementMembers() {
  const require = createRequire(path.join(REPO_ROOT, 'package.json'));
  const typescript = path.dirname(require.resolve('typescript/package.json'));
  const { default: getExePath } = await import(
    url.pathToFileURL(path.join(typescript, 'lib/getExePath.js')).href
  );
  const compiler = getExePath({ fs, module: { createRequire }, path, url });
  const library = readFileSync(path.join(path.dirname(compiler), 'lib.dom.d.ts'), 'utf8');
  /** Interface name to what it extends and what it declares. */
  const interfaces = new Map();
  for (const [, name, heritage, body] of library.matchAll(
    /^interface (\w+)(?:<[^>{]*>)?(?: extends ([^{]+))? \{([\s\S]*?)^\}/gm
  )) {
    const entry = interfaces.get(name) ?? { bases: [], members: [] };
    entry.bases.push(...(heritage?.match(/\b[A-Z]\w*/g) ?? []));
    entry.members.push(
      ...[...body.matchAll(/^ {4}(?:readonly |get |set )?([a-zA-Z]\w*)\??[:(<]/gm)].map(
        (match) => match[1]
      )
    );
    interfaces.set(name, entry);
  }
  const members = new Set();
  const seen = new Set();
  const queue = ['HTMLElement'];
  while (queue.length > 0) {
    const name = queue.pop();
    const entry = interfaces.get(name);
    if (entry === undefined || seen.has(name)) continue;
    seen.add(name);
    for (const member of entry.members) members.add(member);
    queue.push(...entry.bases);
  }
  if (!members.has('title') || !members.has('addEventListener')) {
    throw new UsageError('could not read the members of HTMLElement from lib.dom.d.ts');
  }
  return members;
}

async function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const contract = readJson(root, DATA);
  const modules = readModules(root);
  if (modules.length === 0) throw new UsageError('no element in either manifest; nothing checked');
  const tags = new Set(modules.flatMap((module) => module.declarations.map((e) => e.tagName)));
  const load = (file) => import(url.pathToFileURL(path.join(root, file)).href);
  const { ROWS: rows } = await load(ROWS);
  const { PROPERTIES: properties } = await load(PROPERTIES);
  const problems = [
    ...driftProblems(contract, readFileSync(path.join(root, ADR), 'utf8')),
    ...contractProblems({ contract, htmlMembers: await htmlElementMembers(), modules }),
    ...pageProblems({
      contract,
      html: readFileSync(path.join(root, PAGE), 'utf8'),
      properties,
      rows,
      tags,
    }),
  ];
  if (problems.length > 0) {
    console.log('FAIL component-contract:');
    for (const problem of problems) console.log(`  - ${problem}`);
    return 1;
  }
  console.log(`OK component-contract: ${tags.size} element(s) hold the contract of ADR-0041.`);
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('component-contract', () => main(process.argv.slice(2)));
