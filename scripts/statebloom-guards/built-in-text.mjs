#!/usr/bin/env node
// scripts/statebloom-guards/built-in-text.mjs — every text that `@statebloom/view` and `@statebloom/ui`
// show or announce comes from the message catalog (adrs/0041-component-contract.md §2, "Built-in text"),
// so an application can translate it. English written anywhere else reaches the users of every language.
//
// Usage: node scripts/statebloom-guards/built-in-text.mjs [--root <dir>]   (pnpm run check:built-in-text)
// Exit: 0 clean; 1 a violation; 2 the guard could not run (no source files found).
//
// Reads the syntax tree of packages/view/src and packages/ui/src (tests excluded). Text belongs in the
// object handed to `messageSource({ … })`, which is not looked at. Everywhere else it flags:
//   1. words between the tags of an `html` or `svg` template, or in an attribute that is read out or shown
//      (`aria-label`, `title`, `placeholder`, …);
//   2. a literal that reaches such a place: bound in the template (`aria-label=${x ?? 'Close'}`),
//      `el.textContent = …`, `setAttribute('aria-label', …)`, `announce(…)`, and the value or default of a
//      name such as `label`, `closeLabel`, `message` or `title`;
//   3. any other literal that reads as prose: a capitalized word, or only lowercase words with a space;
//   4. the two forms of a plural (`count === 1 ? 'result' : 'results'`).
// It cannot recognize a single lowercase word that takes another route to the page.
//
// Not flagged, because no user of the page sees it: types, comparisons and `case` labels, arguments of
// `console`, `emitDiagnostic`, `new …Error()`, DOM queries, `icon()` and `iconWithFallback()`, the body of an `…Error` class,
// `Arrow…` and `Page…` key names, and the files of `DEVELOPER_TEXT` below.
//
// For anything else that is not user-visible, write
//     // not-ui-text: <why>
// on the line of the literal, or above the statement, member or entry that holds it. It covers that and
// nothing after it. A comment without a reason, or one that covers nothing, fails.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript/ast';
import { API } from 'typescript/sync';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { isTestFile, lineOf, listFiles, parseOptions, rootFrom, runGuard } from './lib.mjs';

const ROOTS = ['packages/view/src', 'packages/ui/src'];
/** Files whose text is for the developer: checks, diagnostics and the help command. */
const DEVELOPER_TEXT = [
  'packages/ui/src/stylesheet-check.ts',
  'packages/view/src/declared-element-checks.ts',
  'packages/view/src/define-unregistered-element-check.ts',
  'packages/view/src/define-view-callback-collision-check.ts',
  'packages/view/src/define-view-form-check.ts',
  'packages/view/src/define-view-hmr.ts',
  'packages/view/src/diagnostic-registry.ts',
  'packages/view/src/duplicate-runtime-check.ts',
  'packages/view/src/help-cli.ts',
  'packages/view/src/name-check.ts',
  'packages/view/src/script-sinks.ts',
  'packages/view/src/shortcut-check.ts',
  'packages/view/src/bare-signal-read-check.ts',
  'packages/view/src/top-level-signal-read-check.ts',
];

const WORD = /\p{L}{2}/u;
const TEXT_ATTRIBUTE =
  /^[.]?(?:aria-(?:description|label|placeholder|roledescription|valuetext)|aria(?:Description|Label|Placeholder|RoleDescription|ValueText)|alt|innerText|label|placeholder|textContent|title)$/;
/** A name whose value is shown or spoken. */
const TEXT_NAME =
  /^(?:default_?)?(?:\w*(?:Label|Message|Title|Placeholder|Hint|Description)|\w*_(?:LABEL|MESSAGE|TITLE|PLACEHOLDER|HINT|DESCRIPTION|TEXT)|label|message|title|placeholder|hint|description|textContent|innerText|ariaLabel|alt)$/;
const CAPITALIZED = /(?:^|[\s("“])\p{Lu}\p{Ll}/u;
const LOWERCASE_WORDS = /^(?=.*\p{L}{2})[\s\p{Ll}.,!?…]*\s[\s\p{Ll}.,!?…]*$/u;
/** What only a list of utility classes or a selector has. */
const CLASS_TOKEN = /(?:^|\s)!?[a-z]+(?:-[a-z0-9[\]().]+|:)/;
const KEY_OR_CLASS_NAME = /^(?:Arrow|Page)(?:Down|Left|Right|Up)$|^[A-Z]\w*Error$/;
const DEVELOPER_CALL =
  /^(?:console\.\w+|emitDiagnostic|icon|iconWithFallback|\w*Error|(?:[\w.#?!()]+\.)?(?:closest|matches|querySelector|querySelectorAll))$/;
const MARKER = /\/\/\s*not-ui-text\b:?[ \t]*(.*)$/gm;

const isStringNode = (node) => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);

/** The literal chunks of a string or template literal. */
const chunksOf = (node) =>
  isStringNode(node)
    ? [node.text]
    : [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];

/** The literals `node` can evaluate to, through `??`, `||`, `&&`, `?:`, parentheses and `as`. */
function resultsOf(node) {
  if (node === undefined) return [];
  if (isStringNode(node) || ts.isTemplateExpression(node)) return [node];
  if (ts.isConditionalExpression(node)) {
    return [...resultsOf(node.whenTrue), ...resultsOf(node.whenFalse)];
  }
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return resultsOf(node.right);
    return operator === ts.SyntaxKind.QuestionQuestionToken ||
      operator === ts.SyntaxKind.BarBarToken
      ? [...resultsOf(node.left), ...resultsOf(node.right)]
      : [];
  }
  if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) return resultsOf(node.body);
  return ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node)
    ? resultsOf(node.expression)
    : [];
}

function readsAsProse(node) {
  // A CSS unit after an expression is no word.
  const chunks = chunksOf(node).map((chunk) => chunk.replaceAll(/(?<![\w-])(?:px|r?em|ms)\b/g, ''));
  if (isStringNode(node) && KEY_OR_CLASS_NAME.test(node.text)) return false;
  if (chunks.some((chunk) => CAPITALIZED.test(chunk))) return true;
  return (
    chunks.some((chunk) => LOWERCASE_WORDS.test(chunk)) &&
    !chunks.some((chunk) => CLASS_TOKEN.test(chunk))
  );
}

/** Static words of a template, and where each expression goes: an attribute name, `'text'` or `''`. */
function readTemplate(chunks) {
  const words = [];
  const places = [];
  let tag = false;
  let quote = '';
  let comment = false;
  let attribute = '';
  let value = '';
  let text = '';
  const endText = () => {
    // An entity such as `&hellip;` is a sign, not a word.
    const shown = text.replaceAll(/&#?\w+;/g, '').trim();
    if (WORD.test(shown)) words.push(shown);
    text = '';
  };
  const endValue = () => {
    if (TEXT_ATTRIBUTE.test(attribute) && WORD.test(value)) words.push(`${attribute}="${value}"`);
    attribute = '';
    value = '';
  };
  chunks.forEach((chunk, index) => {
    for (let i = 0; i < chunk.length; i += 1) {
      const char = chunk[i];
      if (comment) {
        if (chunk.startsWith('-->', i)) {
          comment = false;
          i += 2;
        }
      } else if (!tag) {
        if (chunk.startsWith('<!--', i)) {
          comment = true;
          i += 3;
        } else if (char === '<') {
          endText();
          tag = true;
          attribute = '';
        } else text += char;
      } else if (quote !== '') {
        if (char === quote) {
          quote = '';
          endValue();
        } else value += char;
      } else if (char === '>') {
        endValue();
        tag = false;
      } else if (char === '"' || char === "'") quote = char;
      else if (/\s/.test(char)) endValue();
      else if (char !== '=') attribute += char;
    }
    if (index < chunks.length - 1) {
      if (comment) places.push('');
      else if (tag) places.push(attribute);
      else {
        endText();
        places.push('text');
      }
    }
  });
  endText();
  return { words, places };
}

const nameOf = (name) =>
  name !== undefined &&
  (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name))
    ? name.text.replace(/^#/, '')
    : '';

/** Findings for one parsed file, before its `not-ui-text` comments: `{ start, text, why }`. */
function findText(sf) {
  const found = new Map();
  const add = (node, why, text = chunksOf(node).join('${…}')) => {
    const start = node.getStart(sf);
    if (!found.has(start)) found.set(start, { start, text: text.replaceAll(/\s+/g, ' '), why });
  };
  const addShown = (node, why) => {
    for (const literal of resultsOf(node)) {
      if (chunksOf(literal).some((chunk) => WORD.test(chunk))) add(literal, why);
    }
  };
  const addNamed = (name, value) => {
    if (value !== undefined && TEXT_NAME.test(nameOf(name))) {
      addShown(value, `\`${nameOf(name)}\``);
    }
  };

  const visit = (node) => {
    if (
      ts.isTypeNode(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isModuleDeclaration(node)
    ) {
      return;
    }
    if (ts.isTaggedTemplateExpression(node)) {
      const { template } = node;
      const { words, places } = readTemplate(chunksOf(template));
      for (const text of words) add(template, 'in the markup', text);
      if (ts.isTemplateExpression(template)) {
        template.templateSpans.forEach(({ expression }, index) => {
          const place = places[index];
          if (place === 'text' || TEXT_ATTRIBUTE.test(place)) {
            addShown(expression, place === 'text' ? 'shown as text' : `bound to \`${place}\``);
          }
          visit(expression);
        });
      }
      return;
    }
    if (ts.isClassDeclaration(node)) {
      const base =
        /** @type {any} */ (node.heritageClauses?.[0]?.types[0])?.expression?.getText(sf) ?? '';
      if (/Error$/.test(base)) return;
    }
    if (ts.isNewExpression(node) && /Error$/.test(node.expression.getText(sf))) return;
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf);
      if (callee === 'messageSource') {
        node.arguments.slice(1).forEach(visit);
        return;
      }
      if (DEVELOPER_CALL.test(callee)) return;
      if (callee === 'announce') addShown(node.arguments[0], 'announced');
      if (/\.setAttribute$/.test(callee)) {
        const [name, value] = node.arguments;
        if (name !== undefined && isStringNode(name) && TEXT_ATTRIBUTE.test(name.text)) {
          addShown(value, `set as \`${name.text}\``);
        }
      }
    }
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      if (
        operator === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        operator === ts.SyntaxKind.ExclamationEqualsEqualsToken
      ) {
        for (const side of [node.left, node.right]) if (!isStringNode(side)) visit(side);
        return;
      }
      if (operator === ts.SyntaxKind.EqualsToken) {
        addNamed(ts.isPropertyAccessExpression(node.left) ? node.left.name : node.left, node.right);
      }
      if (operator === ts.SyntaxKind.QuestionQuestionToken) {
        addNamed(ts.isPropertyAccessExpression(node.left) ? node.left.name : node.left, node.right);
      }
    }
    if (ts.isCaseClause(node)) {
      if (!isStringNode(node.expression)) visit(node.expression);
      node.statements.forEach(visit);
      return;
    }
    if (
      ts.isPropertyAssignment(node) ||
      ts.isPropertyDeclaration(node) ||
      ts.isVariableDeclaration(node) ||
      ts.isParameterDeclaration(node) ||
      ts.isBindingElement(node)
    ) {
      addNamed(node.name, node.initializer);
    }
    if (
      ts.isConditionalExpression(node) &&
      isStringNode(node.whenTrue) &&
      isStringNode(node.whenFalse) &&
      /[=>]\s*1$/.test(node.condition.getText(sf)) &&
      WORD.test(node.whenTrue.text)
    ) {
      add(node.whenTrue, 'a plural');
    }
    if ((isStringNode(node) || ts.isTemplateExpression(node)) && readsAsProse(node)) {
      add(node, 'reads as prose');
    }
    node.forEachChild(visit);
  };
  sf.forEachChild(visit);
  return [...found.values()].sort((a, b) => a.start - b.start);
}

/** The `not-ui-text` comments of a file: `{ line, reason, start, end }`, the text each covers. */
function markersOf(sf) {
  const { text } = sf;
  const markers = [...text.matchAll(MARKER)].map((match) => {
    const lineStart = text.lastIndexOf('\n', match.index) + 1;
    const own = text.slice(lineStart, match.index).trim() === '';
    // A comment on a line of its own covers what follows it and any further comments.
    const after = own
      ? match.index +
        /^(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/.exec(text.slice(match.index))?.[0].length
      : lineStart;
    return {
      end: own ? after : match.index,
      line: lineOf(text, match.index),
      own,
      reason: match[1].trim(),
      start: after,
    };
  });
  if (markers.some(({ own }) => own)) {
    const visit = (node) => {
      const start = node.getStart(sf);
      for (const marker of markers) {
        if (marker.own && marker.start === start) marker.end = Math.max(marker.end, node.getEnd());
      }
      node.forEachChild(visit);
    };
    sf.forEachChild(visit);
  }
  return markers;
}

/** What is wrong in one parsed file: `{ line, description }[]`. */
function checkFile(sf) {
  const markers = markersOf(sf);
  const used = new Set();
  const findings = [];
  for (const { start, text, why } of findText(sf)) {
    const covering = markers.find((marker) => start >= marker.start && start < marker.end);
    if (covering === undefined) {
      findings.push({ line: lineOf(sf.text, start), description: `${why}: ${text.slice(0, 120)}` });
    } else used.add(covering);
  }
  for (const marker of markers) {
    if (marker.reason === '') {
      findings.push({ line: marker.line, description: '`not-ui-text` without a reason' });
    } else if (!used.has(marker)) {
      findings.push({ line: marker.line, description: '`not-ui-text` covers no text; remove it' });
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const files = listFiles(
    root,
    ROOTS,
    (rel) =>
      rel.endsWith('.ts') &&
      !isTestFile(rel) &&
      !/\.test\.support\.ts$|\/test-setup\.ts$|\/__fixtures__\//.test(rel)
  );
  if (files.length === 0) {
    console.error(
      `built-in-text: no source files under ${ROOTS.join(', ')}; refusing to report green.`
    );
    return 2;
  }
  let errors = 0;
  const api = new API();
  try {
    for (const rel of files) {
      const sf = api.createSourceFile(rel, readFileSync(join(root, rel), 'utf8')).sourceFile;
      if (DEVELOPER_TEXT.includes(rel)) {
        if (findText(sf).length > 0) continue;
        console.log(`FAIL ${rel}: has no text; remove it from DEVELOPER_TEXT in this guard.`);
        errors += 1;
        continue;
      }
      for (const { line, description } of checkFile(sf)) {
        console.log(`FAIL ${rel}:${line}: ${description}`);
        errors += 1;
      }
    }
  } finally {
    api.close();
  }
  // A fixture tree has none of the files; the repository has to have all of them.
  if (DEVELOPER_TEXT.some((rel) => files.includes(rel))) {
    for (const rel of DEVELOPER_TEXT.filter((file) => !existsSync(join(root, file)))) {
      console.log(`FAIL ${rel}: is gone; remove it from DEVELOPER_TEXT in this guard.`);
      errors += 1;
    }
  }
  if (errors > 0) {
    console.log(`FAIL built-in-text: ${errors} finding(s).`);
    console.log(
      'Text a user sees or hears goes into the message catalog: add it to the group of the element in'
    );
    console.log(
      'packages/<package>/src/messages.ts and to the messageSource() call in its module, and read it from'
    );
    console.log('there. For text no user of the page sees, write `// not-ui-text: <why>`.');
    return 1;
  }
  console.log(`OK built-in-text: no text outside the message catalog in ${files.length} file(s).`);
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('built-in-text', () => main(process.argv.slice(2)));
