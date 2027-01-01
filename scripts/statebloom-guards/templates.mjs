#!/usr/bin/env node
// scripts/statebloom-guards/templates.mjs — checks the html`…` templates of this repository against the
// types of the elements, with the tool an adopter gets (`statebloom-template-check`, from
// packages/template-check): an unknown tag, attribute, property or event, and a value of the
// wrong type.
//
// Usage: node scripts/statebloom-guards/templates.mjs   (pnpm run check:templates)
// Exit: 0 clean; 1 a template is wrong; 2 the check did not run to a result, which is never a pass.
//
// Two runs, both against the sources of the packages, so nothing has to be built:
//   - the published packages, the gallery and the other examples, which the docs pages quote, and the
//     scaffold (templates/tsconfig.json);
//   - every code block the docs show: the published prose, the doc comments of the packages and the
//     README of the scaffold. A block is a fragment: a name or an import it leaves out is no finding, and an
//     unknown tag only is when it is close to a known one.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { transformSync } from 'esbuild';
import { checkTemplates } from '../../packages/template-check/lib/check.mjs';
import { codeBlocks } from '../lib/doc-code.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { corpusOf } from '../lib/prose.mjs';
import { isTestFile, listFiles, parseOptions, REPO_ROOT, runGuard } from './lib.mjs';

const CONFIG = 'scripts/statebloom-guards/templates/tsconfig.json';
const SCAFFOLD_README = 'packages/create-statebloom/template/README.md';
const SOURCES = ['packages/ui/src', 'packages/view/src'];
// A value that does not fit its place. In a fragment `tsc` has more to say about the value itself, whose
// names and types the block leaves out.
const MISFIT = new Set([2322, 2345, 2820]);

// What a fragment can be: whole statements, members of an object, or members of a class. The line numbers
// stay as they are.
const FORMS = [
  (code) => `${code}\nexport {};\n`,
  (code) => `export const example = { ${code}\n};\n`,
  (code) => `export class Example extends HTMLElement { ${code}\n}\n`,
];

/** `code` as a module; `undefined` for a sketch that is no TypeScript (`field({ … }, ...)`). */
function moduleOf(code) {
  return FORMS.map((form) => form(code)).find((source) => {
    try {
      transformSync(source, { loader: 'ts', logLevel: 'silent' });
      return true;
    } catch {
      return false;
    }
  });
}

/** The documented templates as modules: `{ name, source, path, line }`. `source` is undefined for a
 * block that is no TypeScript. */
export function documentedModules(root) {
  const docs = new Map(
    [...corpusOf(root)].map(([path, file]) => [path, readFileSync(file, 'utf8')])
  );
  const sources = listFiles(root, SOURCES, (rel) => rel.endsWith('.ts') && !isTestFile(rel));
  for (const path of [SCAFFOLD_README, ...sources]) {
    if (existsSync(join(root, path))) docs.set(path, readFileSync(join(root, path), 'utf8'));
  }
  const modules = [];
  for (const [path, text] of docs) {
    for (const { code, lang, line } of codeBlocks(text)) {
      // The modules the scaffold README shows are a project: templates.test.ts checks them together.
      if (/^\/\/ src\//.test(code)) continue;
      let source;
      if (/^[jt]s$/.test(lang) && /\bhtml`/.test(code)) source = moduleOf(code);
      else if (lang === 'html' && !/<!doctype|<html|<script/i.test(code)) {
        source = `export const example = html\`${code.replaceAll(/[`\\]|\$\{/g, String.raw`\$&`)}\`;\n`;
      } else continue;
      modules.push({ line, name: `example-${modules.length}.ts`, path, source });
    }
  }
  return modules;
}

function checkDocs(root) {
  const modules = documentedModules(root);
  if (modules.length === 0) return { findings: [], sketches: [], templates: 0 };
  const dir = join(root, '.cache/doc-templates');
  rmSync(dir, { force: true, recursive: true });
  mkdirSync(dir, { recursive: true });
  const sketches = modules.filter(({ source }) => source === undefined);
  for (const { name, source } of modules) {
    if (source !== undefined) writeFileSync(join(dir, name), source);
  }
  writeFileSync(
    join(dir, 'elements.ts'),
    [
      'ui',
      'view/overlays',
      'view/primitives',
      'view/reorder-list',
      'view/table',
      'view/virtual-list',
    ]
      .map((entry) => `import '@statebloom/${entry}';\n`)
      // The element of the page "Forms", which prints its source and then uses it.
      .concat("import '../../examples/devtools-demo/src/docs/star-rating.js';\n")
      .join('')
  );
  const config = join(dir, 'tsconfig.json');
  writeFileSync(
    config,
    JSON.stringify({ extends: relative(dir, join(root, CONFIG)), exclude: [], include: ['*.ts'] })
  );
  const { findings, templates } = checkTemplates(config);
  return {
    findings: findings
      .filter(
        ({ message, rule, typescript }) =>
          rule !== 'missing-import' &&
          (rule !== 'wrong-type' || (typescript !== undefined && MISFIT.has(typescript))) &&
          (rule !== 'unknown-tag' || message.includes('Did you mean'))
      )
      .map((finding) => {
        const { line, path } = modules.find(({ name }) => finding.file.endsWith(name));
        return { ...finding, file: join(root, path), line: line + finding.line - 1 };
      }),
    sketches,
    templates,
  };
}

function main(argv) {
  parseOptions(argv, []);
  const root = REPO_ROOT;
  const code = checkTemplates(join(root, CONFIG));
  if (code.templates === 0) {
    console.error('templates: found no template; refusing to report green.');
    return 2;
  }
  const docs = checkDocs(root);
  const findings = [...code.findings, ...docs.findings];
  for (const { column, file, line, message, rule } of findings) {
    console.log(`FAIL ${relative(root, file)}:${line}:${column}: ${rule}: ${message}`);
  }
  for (const { line, path } of docs.sketches) {
    console.log(`templates: not read, because it is no complete code: ${path}:${line}`);
  }
  if (findings.length > 0) return 1;
  console.log(
    `OK templates: ${code.templates} in the packages, the examples and the scaffold, ${docs.templates} in the docs.`
  );
  return 0;
}

if (isEntryPoint(import.meta.url)) await runGuard('templates', () => main(process.argv.slice(2)));
