// What the conformance records of a repository add up to, read once for everything that depends on it:
// the record checker, the release gate, the claim guard and the conformance pages of the docs site. It
// uses only Node, so each of them runs without an install.
import { createSourceIndex, sourceHash } from './source-files.mjs';
import {
  entryQuestion,
  isRequired,
  isScreenReaderCheck,
  readRecord,
  recordProblems,
  sectionIds,
} from './records.mjs';

/**
 * Every gallery section with its evidence: `{ id, problems, entries }`. `problems` says what is wrong
 * with the record (empty for a valid one), and each entry has `stale: true` when the section's sources
 * changed after it was made. A record that is missing or malformed has no entries.
 */
export function readEvidence(root) {
  const index = createSourceIndex(root);
  return sectionIds(root).map((id) => {
    let record;
    try {
      record = readRecord(root, id);
    } catch (error) {
      return { entries: [], id, problems: [`is not JSON: ${error.message}`] };
    }
    if (record === null) {
      return {
        entries: [],
        id,
        problems: [`is missing: the gallery section "${id}" has no conformance record`],
      };
    }
    const problems = recordProblems(id, record);
    const current = sourceHash(root, id, index);
    const entries = Array.isArray(record.entries) ? record.entries : [];
    return {
      entries: entries.map((entry) => ({ ...entry, stale: entry?.sourceHash !== current })),
      id,
      problems,
    };
  });
}

/**
 * Whether only a review or a screen reader run can renew the entry. `check-gallery` is left out: the
 * same check runs again on every pull request, so its record is never the only evidence.
 */
const isManual = ({ check, method }) => method !== 'automated' || isScreenReaderCheck(check);

/**
 * The review and screen reader entries of a required question that say `not-tested` while no other
 * entry answers the same question: a person's result also closes what a script or an agent left open.
 */
export function openEntries(entries) {
  const answered = new Set(
    entries
      .filter(({ result }) => result !== 'not-tested')
      // A criterion is answered by whatever a person used to judge it.
      .flatMap((entry) =>
        isScreenReaderCheck(entry.check) ? [entryQuestion(entry)] : [entry.check]
      )
  );
  return entries.filter(
    (entry) =>
      entry.result === 'not-tested' &&
      isManual(entry) &&
      isRequired(entry) &&
      !answered.has(isScreenReaderCheck(entry.check) ? entryQuestion(entry) : entry.check)
  );
}

/** What keeps the evidence from supporting a release, one line per section; empty when nothing does. */
export function releaseFindings(evidence) {
  return evidence.flatMap(({ entries, id, problems }) => {
    const reasons = [];
    if (problems.length > 0) {
      reasons.push(
        `its record is not complete (${problems.length} problem(s), the first: ${problems[0]})`
      );
    }
    const stale = entries.filter((entry) => entry.stale && isManual(entry) && isRequired(entry));
    const heard = stale.filter(({ check }) => isScreenReaderCheck(check)).length;
    if (heard > 0) reasons.push(`${heard} screen reader entries are about older code`);
    if (stale.length > heard) {
      reasons.push(`reviews of older code: ${stale.length - heard}`);
    }
    const open = openEntries(entries).filter(({ approval }) => approval === undefined);
    if (open.length > 0) {
      reasons.push(
        `not tested, without the owner's approval: ${open.map(entryQuestion).join(', ')}`
      );
    }
    // Every method counts, `check-gallery` too: another method's pass does not undo a failure.
    const failed = entries.filter(
      ({ approval, result }) => result === 'fail' && approval === undefined
    );
    if (failed.length > 0) {
      const named = failed.map((entry) => `${entryQuestion(entry)} (#${entry.issue})`);
      reasons.push(`failed, without the owner's approval: ${named.join(', ')}`);
    }
    return reasons.length === 0 ? [] : [`conformance of ${id}: ${reasons.join('; ')}`];
  });
}
