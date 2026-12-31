#!/usr/bin/env node
// `statebloom-template-check [-p <tsconfig.json>] [--json]`: checks the html`` templates of a project
// against the types of its elements. See ../lib/check.mjs. Without `-p` it reads ./tsconfig.json.
// `statebloom-template-check --lsp` is a language server for an editor. See ../lib/server.mjs.
//
// Each finding is `file(line,column): error <rule>: <message>`, the form `tsc` uses. With `--json` there
// is one JSON document on stdout; README.md, "JSON output".
// Exit: 0 no finding; 1 findings; 2 the check could not run, which is not a pass.
import { statSync } from 'node:fs';
import console from 'node:console';
import { join, relative } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { checkTemplates, TemplateCheckError } from '../lib/check.mjs';
import { serve } from '../lib/server.mjs';

const USAGE = `Usage: statebloom-template-check [-p <tsconfig.json or its directory>] [--json]
       statebloom-template-check --lsp`;

/** The options, or `undefined` for a command line it does not know. */
function readOptions() {
  try {
    const { values } = parseArgs({
      options: {
        json: { type: 'boolean' },
        lsp: { type: 'boolean' },
        project: { type: 'string', short: 'p' },
        // Editors add it to the command of a language server.
        stdio: { type: 'boolean' },
      },
    });
    const isServer = values.lsp === true;
    const forCheck = values.json !== undefined || values.project !== undefined;
    return (isServer && forCheck) || (!isServer && values.stdio) ? undefined : values;
  } catch {
    return undefined;
  }
}

/** @param {{ json?: boolean, project?: string }} options */
function check({ json, project = '.' }) {
  const isDirectory = statSync(project, { throwIfNoEntry: false })?.isDirectory() === true;
  const result = checkTemplates(isDirectory ? join(project, 'tsconfig.json') : project);
  const { files, templates } = result;
  const findings = result.findings.map(({ code, column, file, fix, line, message, rule }) => ({
    code,
    column,
    file: relative('', file),
    fix,
    line,
    message,
    rule,
  }));
  const count = findings.length;
  if (json) {
    const ok = count === 0;
    console.log(JSON.stringify({ version: 1, ok, files, templates, findings }, null, 2));
  } else {
    for (const { column, file, line, message, rule } of findings) {
      console.log(`${file}(${line},${column}): error ${rule}: ${message}`);
    }
    console.log(
      `${count} template problem${count === 1 ? '' : 's'} in ${templates} templates of ${files} files.`
    );
  }
  process.exitCode = count === 0 ? 0 : 1;
}

const options = readOptions();
if (options === undefined) {
  console.error(USAGE);
  process.exitCode = 2;
} else if (options.lsp) {
  serve(process.stdin, process.stdout, () => process.exit());
} else {
  try {
    check(options);
  } catch (error) {
    if (!(error instanceof TemplateCheckError)) throw error;
    console.error(`statebloom-template-check: ${error.message}`);
    process.exitCode = 2;
  }
}
