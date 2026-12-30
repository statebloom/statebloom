#!/usr/bin/env node
// scripts/statebloom-guards/agent-guidance.mjs — hold the text a coding agent always loads to a size. The
// scaffold's AGENTS.md is in the context of every task, and the skill of every task that writes StateBloom
// code, so each byte there leaves less room for the work.
//
// Usage: node scripts/statebloom-guards/agent-guidance.mjs [--root <dir>]   (pnpm run check:agent-guidance)
// Exit: 0 every file within its ceiling; 1 one is over; 2 the guard could not run (a missing file or budget).
//
// agent-guidance-budget.json, beside this file, has a ceiling in bytes for each file and the reason for its
// number. Remedy: cut text, first what a tool reports by itself or the skill says already, or raise the
// ceiling in the same change and update the reason.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

const BUDGET_FILE = 'scripts/statebloom-guards/agent-guidance-budget.json';

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  if (!existsSync(join(root, BUDGET_FILE))) throw new UsageError(`${BUDGET_FILE} is missing.`);
  /** @type {Record<string, { ceiling: number, reason: string }>} */
  const budget = JSON.parse(readFileSync(join(root, BUDGET_FILE), 'utf8'));
  const files = Object.entries(budget);
  if (files.length === 0) throw new UsageError(`${BUDGET_FILE} names no file.`);
  let failed = false;
  for (const [file, { ceiling, reason }] of files) {
    if (!Number.isInteger(ceiling) || ceiling <= 0 || !reason) {
      throw new UsageError(`${BUDGET_FILE}: ${file} needs a "ceiling" in bytes and a "reason".`);
    }
    if (!existsSync(join(root, file))) throw new UsageError(`${file} is missing.`);
    const { size } = statSync(join(root, file));
    const over = size - ceiling;
    if (over > 0) {
      failed = true;
      console.log(
        `FAIL ${file}: ${size} bytes, ceiling ${ceiling}, ${over} over. Cut text, or raise the ceiling in ` +
          `${BUDGET_FILE} and say why there.`
      );
    } else console.log(`OK ${file}: ${size} bytes, ceiling ${ceiling}.`);
  }
  return failed ? 1 : 0;
}

await runGuard('agent-guidance', () => main(process.argv.slice(2)));
