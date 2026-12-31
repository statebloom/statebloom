#!/usr/bin/env node
// benchmarks/agents/harness/command-log.mjs — stands before npm, npx and pnpm on the agent's PATH. It runs the real
// command, passes its output on, and appends one line to $AGENT_EVAL_LOG: when it ended, with what status, and the
// StateBloom diagnostic codes it printed. So the harness knows when `npm run verify` first passed, in every stack and
// whatever the agent makes of the output. It is copied out of the repository before a run.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { basename } from 'node:path';
import process from 'node:process';

const name = basename(process.argv[1]);
const args = process.argv.slice(2);
// Without this file's directory, so that the command and what it starts find the real ones.
const PATH = process.env.AGENT_EVAL_PATH;
const child = spawn(name, args, {
  env: { ...process.env, PATH },
  stdio: ['inherit', 'pipe', 'pipe'],
});
let output = '';
const pass = (from, to) =>
  from.on('data', (chunk) => {
    output += chunk;
    to.write(chunk);
  });
pass(child.stdout, process.stdout);
pass(child.stderr, process.stderr);
child.on('error', (error) => {
  process.stderr.write(`${name}: ${error.message}\n`);
  process.exitCode = 127;
});
child.on('close', (status) => {
  const codes = [...new Set([...output.matchAll(/\[(SB\d{3})\]/g)].map(([, code]) => code))];
  appendFileSync(
    process.env.AGENT_EVAL_LOG ?? '',
    `${JSON.stringify({ at: Date.now(), codes, command: [name, ...args].join(' '), status: status ?? 1 })}\n`
  );
  process.exitCode = status ?? 1;
});
