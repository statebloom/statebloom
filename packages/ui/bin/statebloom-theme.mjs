#!/usr/bin/env node
// `statebloom-theme <file> --accent <token>`: see theme/cli.mjs.
import process from 'node:process';
import { runThemeCli } from '../theme/cli.mjs';

process.exitCode = runThemeCli(process.argv.slice(2), {
  cwd: process.cwd(),
  err: (line) => process.stderr.write(`${line}\n`),
  out: (line) => process.stdout.write(`${line}\n`),
});
