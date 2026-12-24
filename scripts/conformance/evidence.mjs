// What the conformance records of a repository add up to, read once for everything that depends on it:
// the record checker, the release gate, the claim guard and the conformance pages of the docs site. It
// uses only Node, so each of them runs without an install.
import { createSourceIndex, sourceHash } from './source-files.mjs';
import { isScreenReaderCheck, readRecord, recordProblems, sectionIds } from './records.mjs';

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

/** What keeps the evidence from supporting a release, one line per section; empty when nothing does. */
export function releaseFindings(evidence) {
  return evidence.flatMap(({ entries, id, problems }) => {
    const reasons = [];
    if (problems.length > 0) {
      reasons.push(
        `its record is not complete (${problems.length} problem(s), the first: ${problems[0]})`
      );
    }
    const stale = entries.filter((entry) => entry.stale && isManual(entry));
    const heard = stale.filter(({ check }) => isScreenReaderCheck(check)).length;
    if (heard > 0) reasons.push(`${heard} screen reader entries are about older code`);
    if (stale.length > heard) {
      reasons.push(`${stale.length - heard} review entries are about older code`);
    }
    return reasons.length === 0 ? [] : [`conformance of ${id}: ${reasons.join('; ')}`];
  });
}
