#!/usr/bin/env node
// Every gallery section has a valid conformance record (packages/ui/conformance/<section>.json).
//
// Fails when a section has no record, a record belongs to no section, a record leaves a question of
// scripts/conformance/criteria.mjs unanswered, an entry is malformed, or a `fail` names no issue.
// scripts/conformance/records.mjs has the format.
//
// An entry whose `sourceHash` differs from the section's current sources is stale: the evidence is
// about older code. Stale entries are listed and do not fail, because no pull request can be asked for
// a screen reader pass, and neither do the review and screen reader entries that say `not-tested`.
// `pnpm release` refuses to publish while there are any, except a `not-tested` one with the owner's
// `approval`, and while any entry says `fail` without one (`releaseFindings` in
// scripts/conformance/evidence.mjs); `--release true` asks the same here.
//
// Remedy: `pnpm run conformance:evidence --section <ids>` repeats the screen reader runs;
// packages/ui/conformance/README.md says how to repeat the review.
//
// Usage: node scripts/statebloom-guards/conformance-records.mjs [--root <dir>] [--release true]
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { openEntries, readEvidence, releaseFindings } from '../conformance/evidence.mjs';
import { entryQuestion, isScreenReaderCheck, RECORDS_DIR } from '../conformance/records.mjs';
import { parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

await runGuard('conformance-records', () => {
  const options = parseOptions(process.argv.slice(2), ['release', 'root']);
  if (![undefined, 'true'].includes(options.release)) {
    throw new UsageError('--release takes true');
  }
  const root = rootFrom(options);
  const evidence = readEvidence(root);
  if (evidence.length === 0) throw new UsageError('no gallery sections found');

  const fileOf = (id) => `${RECORDS_DIR}/${id}.json`;
  const problems = evidence.flatMap(({ id, problems: found }) =>
    found.map((problem) => `${fileOf(id)} ${problem}`)
  );
  const dir = join(root, RECORDS_DIR);
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    if (name.endsWith('.json') && !evidence.some(({ id }) => name === `${id}.json`)) {
      problems.push(`${RECORDS_DIR}/${name} belongs to no gallery section`);
    }
  }
  const outdated = evidence.filter(({ entries }) => entries.some((entry) => entry.stale));
  for (const { entries, id } of outdated) {
    const old = Map.groupBy(
      entries.filter((entry) => entry.stale),
      ({ check, method }) =>
        isScreenReaderCheck(check) ? 'screen reader' : method === 'automated' ? check : 'review'
    );
    const counts = [...old].map(([kind, stale]) => `${stale.length} ${kind}`);
    console.log(`stale: ${fileOf(id)}: ${counts.join(', ')}`);
  }
  for (const { entries, id } of evidence) {
    for (const entry of openEntries(entries)) {
      const approved = entry.approval ? ` (approved: ${entry.approval.link})` : '';
      console.log(`not tested: ${fileOf(id)}: ${entryQuestion(entry)}${approved}`);
    }
  }
  for (const problem of problems) console.error(problem);
  const blockers = options.release === 'true' ? releaseFindings(evidence) : [];
  for (const blocker of blockers) console.error(`blocks a release: ${blocker}`);
  if (problems.length > 0 || blockers.length > 0) {
    console.error(
      `FAIL conformance-records: ${problems.length} problem(s), ${outdated.length} stale record(s).`
    );
    return 1;
  }
  const counts = Map.groupBy(
    evidence.flatMap(({ entries }) => entries),
    ({ method, result }) => `${method} ${result}`
  );
  const summary = [...counts].toSorted().map(([key, entries]) => `${entries.length} ${key}`);
  console.log(`OK conformance-records: ${evidence.length} records; ${summary.join(', ')}.`);
  return 0;
});
