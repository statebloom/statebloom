#!/usr/bin/env node
// benchmarks/update-baseline.mjs — the only way to change a benchmark baseline. Writes the baseline
// and a new record in benchmarks/baselines/updates/ that says why; commit both. The guard
// `check:benchmark-baselines` fails when a baseline does not match its last record.
//
// Usage: node benchmarks/update-baseline.mjs counts --reason "<why>"
//        node benchmarks/update-baseline.mjs timing --from <results file> --reason "<why>"
//        node benchmarks/update-baseline.mjs interactions --from <results file> --reason "<why>"
//   (pnpm bench:baseline …)
//   counts  measures the counts again and records them
//   timing  adopts a finished, quiet, measured run of all six libraries from benchmarks/results/
//   interactions  adopts a finished, quiet, measured run of the interactions from there
// Exit: 0 written, or the baseline already equals the measurement; 2 bad usage or a run that cannot
// be a baseline. Afterwards, restamp published numbers: `node
// scripts/statebloom-guards/benchmark-published.mjs --write`.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runGuard, UsageError } from '../scripts/statebloom-guards/lib.mjs';
import {
  auditBaseline,
  BASELINES,
  baselinePath,
  hashOf,
  readUpdates,
  updatePath,
  UPDATES_DIR,
} from './baselines.mjs';
import { blindMessage, measureCounts } from './gate/counts.mjs';
import { unusable } from './gate/timing-compare.mjs';
import { REPO_ROOT, RESULTS_DIR } from './harness/config.mjs';
import { summarize } from './harness/summary.mjs';

function adopt(name, from) {
  if (from === undefined) throw new UsageError(`${name} needs --from <results file>`);
  const file = resolve(from);
  if (!file.startsWith(`${RESULTS_DIR}/`)) {
    throw new UsageError(`${from} is not in ${relative(REPO_ROOT, RESULTS_DIR)}/`);
  }
  const results = JSON.parse(readFileSync(file, 'utf8'));
  if (results.suite !== name) throw new UsageError(`${from} is no run for the ${name} baseline`);
  const problems = unusable(results);
  if (problems.length === 0 && name === 'timing' && summarize(results).verdict === null) {
    problems.push(
      'it does not cover all six libraries, so it cannot be the source of a comparison'
    );
  }
  if (problems.length > 0) {
    throw new UsageError(`${from} cannot be the baseline:\n  ${problems.join('\n  ')}`);
  }
  return { results: relative(REPO_ROOT, file), sha256: hashOf(results) };
}

async function recount() {
  const { counts, blind } = await measureCounts();
  if (blind.length > 0) {
    throw new Error(`${blindMessage(blind)}, so these counts cannot be a baseline`);
  }
  return counts;
}

async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { reason: { type: 'string' }, from: { type: 'string' } },
    });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const { positionals, values } = parsed;
  const [name] = positionals;
  if (positionals.length !== 1 || !BASELINES.includes(name)) {
    throw new UsageError(`name one baseline: ${BASELINES.join(' or ')}`);
  }
  const reason = values.reason?.trim();
  if (!reason) throw new UsageError('--reason "<why the baseline changes>" is required');
  const updates = readUpdates(REPO_ROOT, name);
  const audit = auditBaseline(REPO_ROOT, name);
  if (updates.length > 0 && audit.length > 0) {
    throw new UsageError(`restore the baseline and its records first:\n  ${audit.join('\n  ')}`);
  }

  const data = name === 'counts' ? await recount() : adopt(name, values.from);
  const sha256 = hashOf(data);
  const previous = updates.at(-1)?.sha256 ?? null;
  if (sha256 === previous) {
    console.log(`bench:baseline: ${baselinePath(name)} already holds this; nothing written.`);
    return 0;
  }
  const { version } = JSON.parse(
    readFileSync(join(REPO_ROOT, 'packages/view/package.json'), 'utf8')
  );
  const sequence = updates.length + 1;
  const record = {
    baseline: name,
    sequence,
    previous,
    sha256,
    date: new Date().toISOString().slice(0, 10),
    version,
    reason,
  };
  const recordPath = updatePath(name, sequence);
  if (existsSync(join(REPO_ROOT, recordPath))) throw new Error(`${recordPath} already exists`);
  mkdirSync(join(REPO_ROOT, UPDATES_DIR), { recursive: true });
  for (const [path, content] of /** @type {[string, unknown][]} */ ([
    [baselinePath(name), data],
    [recordPath, record],
  ])) {
    writeFileSync(join(REPO_ROOT, path), `${JSON.stringify(content, null, 2)}\n`);
    console.log(`bench:baseline: wrote ${path}`);
  }
  return 0;
}

await runGuard('bench:baseline', () => main(process.argv.slice(2)));
