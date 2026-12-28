#!/usr/bin/env node
// `statebloom-templates [-p <tsconfig.json>]`: checks the html`` templates of a project against the types
// of its elements. See ../templates/check.mjs. Without `-p` it reads ./tsconfig.json.
//
// Each finding is `file(line,column): error <rule>: <message>`, the form `tsc` uses.
// Exit: 0 no finding; 1 findings; 2 the check could not run, which is not a pass.
import { statSync } from 'node:fs';
import console from 'node:console';
import { join, relative } from 'node:path';
import process from 'node:process';
import { checkTemplates, TemplateCheckError } from '../templates/check.mjs';

const args = process.argv.slice(2);
const project = args.length === 0 ? '.' : args[1];
if (args.length > 0 && (args.length !== 2 || !['-p', '--project'].includes(args[0]))) {
  console.error('Usage: statebloom-templates [-p <tsconfig.json or its directory>]');
  process.exitCode = 2;
} else {
  try {
    const isDirectory = statSync(project, { throwIfNoEntry: false })?.isDirectory() === true;
    const result = checkTemplates(isDirectory ? join(project, 'tsconfig.json') : project);
    for (const { file, line, column, rule, message } of result.findings) {
      console.log(`${relative('', file)}(${line},${column}): error ${rule}: ${message}`);
    }
    const count = result.findings.length;
    console.log(
      `${count} template problem${count === 1 ? '' : 's'} in ${result.templates} templates of ${result.files} files.`
    );
    process.exitCode = count === 0 ? 0 : 1;
  } catch (error) {
    if (!(error instanceof TemplateCheckError)) throw error;
    console.error(`statebloom-templates: ${error.message}`);
    process.exitCode = 2;
  }
}
