#!/usr/bin/env node
// scripts/statebloom-guards/component-names.mjs — every published element is named by one rule
// (adrs/0041-component-contract.md §7).
//
// Usage: node scripts/statebloom-guards/component-names.mjs [--root <dir>]   (pnpm run check:component-names)
// Exit: 0 clean; 1 a violation, each printed with its remedy; 2 the guard could not run.
//
// Reads the committed packages/{ui,view}/custom-elements.json and the sources they were generated
// from. The allowed words and the factory exceptions are in component-name-words.mjs.
//
// A tag of more than one word passes when it starts with another registered tag and the rest is a part
// word, or when its last word is a head noun. A factory is an export of an element's module that is
// made by `elementFactory()` or typed to return a `TemplateResult`; it is named after its tag in camel
// case.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript/ast';
import { API } from 'typescript/sync';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { FACTORY_EXCEPTIONS, HEAD_NOUNS, PART_WORDS } from './component-name-words.mjs';
import { parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

const WORDS = 'scripts/statebloom-guards/component-name-words.mjs';
const RULE =
  "A component name is an English noun phrase with the head noun last; a part is its parent's tag, then the part; a one-word name follows HTML or ARIA (ADR-0041 §7).";

const camel = (name) => name.replaceAll(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
/** The name of a tag without its prefix. */
const nameOf = (tag) => tag.slice(tag.indexOf('-') + 1);

/** The manifest modules of both packages, each `{ file, tags }`. */
function shippedModules(root) {
  return ['ui', 'view'].flatMap((name) => {
    const manifest = `packages/${name}/custom-elements.json`;
    const path = join(root, manifest);
    if (!existsSync(path)) throw new UsageError(`${manifest} does not exist under ${root}`);
    return JSON.parse(readFileSync(path, 'utf8')).modules.map((module) => ({
      file: `packages/${name}/${module.path}`,
      tags: module.declarations.flatMap((declaration) => declaration.tagName ?? []),
    }));
  });
}

/** The tags that fit neither way of naming an element. */
export function tagProblems(tags) {
  return tags
    .filter((tag) => {
      const words = nameOf(tag).split('-');
      if (words.length === 1 || HEAD_NOUNS.has(words.at(-1))) return false;
      return !tags.some(
        (parent) => tag.startsWith(`${parent}-`) && PART_WORDS.has(tag.slice(parent.length + 1))
      );
    })
    .map(
      (tag) =>
        `<${tag}> is neither a name that ends in a head noun nor a part of a registered tag. ${RULE} Rename it, or add the word to HEAD_NOUNS or PART_WORDS in ${WORDS} in the same change, where a reviewer sees it.`
    );
}

const exported = (statement) =>
  statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;

const returnsTemplate = (type, sourceFile) =>
  type?.getText(sourceFile).includes('TemplateResult') ?? false;

/** The names of the factories `sourceFile` exports. */
function factoriesOf(sourceFile) {
  const factories = [];
  for (const statement of sourceFile.statements) {
    if (!exported(statement)) continue;
    if (ts.isFunctionDeclaration(statement)) {
      if (returnsTemplate(statement.type, sourceFile)) factories.push(statement.name?.text);
    } else if (ts.isVariableStatement(statement)) {
      for (const { initializer, name, type } of statement.declarationList.declarations) {
        let value = initializer;
        while (value && (ts.isAsExpression(value) || ts.isParenthesizedExpression(value))) {
          value = value.expression;
        }
        const made =
          value !== undefined &&
          ts.isCallExpression(value) &&
          value.expression.getText(sourceFile) === 'elementFactory';
        if (made || returnsTemplate(type, sourceFile)) factories.push(name.getText(sourceFile));
      }
    }
  }
  return factories;
}

/** Factories that are not named after a tag of their module, and exceptions nothing uses. */
export function factoryProblems(modules) {
  const problems = [];
  const used = new Set();
  for (const { factories, file, tags } of modules) {
    for (const factory of factories) {
      if (tags.some((tag) => camel(nameOf(tag)) === factory)) continue;
      const exception = FACTORY_EXCEPTIONS.find(
        (entry) => entry.factory === factory && tags.includes(entry.tag)
      );
      if (exception) {
        used.add(exception);
        continue;
      }
      problems.push(
        `${file}: the factory \`${factory}\` does not match its tag; a factory is its tag in camel case, here \`${tags.map((tag) => camel(nameOf(tag))).join('` or `')}\`. ${RULE} Rename it, or add it to FACTORY_EXCEPTIONS with its reason in ${WORDS} in the same change, where a reviewer sees it.`
      );
    }
  }
  for (const entry of FACTORY_EXCEPTIONS) {
    // A tree without the element has no use for its exception.
    if (!used.has(entry) && modules.some(({ tags }) => tags.includes(entry.tag))) {
      problems.push(
        `${WORDS} lists the factory \`${entry.factory}\` for <${entry.tag}>, which has no such factory. Remove the entry.`
      );
    }
  }
  return problems;
}

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const modules = shippedModules(root).filter(({ tags }) => tags.length > 0);
  const tags = modules.flatMap((module) => module.tags);
  if (tags.length === 0) throw new UsageError('found no shipped element; nothing was checked');
  const api = new API();
  try {
    for (const module of modules) {
      const path = join(root, module.file);
      if (!existsSync(path)) throw new UsageError(`${module.file} does not exist under ${root}`);
      module.factories = factoriesOf(
        api.createSourceFile(module.file, readFileSync(path, 'utf8')).sourceFile
      );
    }
  } finally {
    api.close();
  }
  const problems = [...tagProblems(tags), ...factoryProblems(modules)];
  if (problems.length > 0) {
    console.log('FAIL component-names:');
    for (const problem of problems) console.log(`  - ${problem}`);
    return 1;
  }
  const factories = modules.reduce((count, module) => count + module.factories.length, 0);
  console.log(
    `OK component-names: ${tags.length} element(s) and ${factories} factory(ies) checked.`
  );
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('component-names', () => main(process.argv.slice(2)));
