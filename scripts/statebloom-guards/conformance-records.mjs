#!/usr/bin/env node
// Every gallery section has a valid conformance record (packages/ui/conformance/<section>.json).
//
// Fails when a section has no record, a record belongs to no section, a record leaves a question of
// scripts/conformance/criteria.mjs unanswered, an entry is malformed, or a `fail` names no issue.
// scripts/conformance/records.mjs has the format.
//
// An entry whose `sourceHash` differs from the section's current sources is stale: the evidence is
// about older code. Stale entries are listed and do not fail, because no pull request can be asked for
// a screen reader pass; `--stale fail` makes them fail, for a release.
//
// Remedy: `pnpm run conformance:evidence --section <ids>` repeats the screen reader runs;
// packages/ui/conformance/README.md says how to repeat the review.
//
// Usage: node scripts/statebloom-guards/conformance-records.mjs [--root <dir>] [--stale list|fail]
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RECORDS_DIR, readRecord, recordProblems, sectionIds } from '../conformance/records.mjs';
import { createSourceIndex, sourceHash } from '../conformance/source-files.mjs';
import { parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

await runGuard('conformance-records', () => {
  const options = parseOptions(process.argv.slice(2), ['root', 'stale']);
  const { stale = 'list' } = options;
  if (!['fail', 'list'].includes(stale)) throw new UsageError('--stale takes list or fail');
  const root = rootFrom(options);
  const sections = sectionIds(root);
  if (sections.length === 0) throw new UsageError('no gallery sections found');

  const problems = [];
  const outdated = [];
  const counts = new Map();
  const index = createSourceIndex(root);
  for (const section of sections) {
    const file = `${RECORDS_DIR}/${section}.json`;
    let record;
    try {
      record = readRecord(root, section);
    } catch (error) {
      problems.push(`${file} is not JSON: ${error.message}`);
      continue;
    }
    if (record === null) {
      problems.push(
        `${file} is missing: the gallery section "${section}" has no conformance record`
      );
      continue;
    }
    const found = recordProblems(section, record);
    problems.push(...found.map((problem) => `${file} ${problem}`));
    if (found.length > 0) continue;
    for (const { method, result } of record.entries) {
      const key = `${method} ${result}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const current = sourceHash(root, section, index);
    const old = record.entries.filter((entry) => entry.sourceHash !== current);
    if (old.length > 0) {
      outdated.push(`${file}: ${old.length} of ${record.entries.length} entries are stale`);
    }
  }
  const dir = join(root, RECORDS_DIR);
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    if (name.endsWith('.json') && !sections.includes(name.slice(0, -'.json'.length))) {
      problems.push(`${RECORDS_DIR}/${name} belongs to no gallery section`);
    }
  }

  for (const line of outdated) console.log(`stale: ${line}`);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0 || (stale === 'fail' && outdated.length > 0)) {
    console.error(
      `FAIL conformance-records: ${problems.length} problem(s), ${outdated.length} stale record(s).`
    );
    return 1;
  }
  const summary = [...counts].toSorted().map(([key, count]) => `${count} ${key}`);
  console.log(`OK conformance-records: ${sections.length} records; ${summary.join(', ')}.`);
  return 0;
});
