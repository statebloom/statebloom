// benchmarks/baselines.mjs — the committed baselines, the record each update leaves, and the
// results file a baseline of times points at. Shared by the update command, the timing gate and the
// guards in scripts/statebloom-guards/.
//
//   benchmarks/baselines/counts.json          the count gate's baseline
//   benchmarks/baselines/timing.json          `{ results, sha256 }`: the results file under
//                                             benchmarks/results/ that is the timing baseline and
//                                             the only source of published numbers; absent until
//                                             the first measured run is adopted
//   benchmarks/baselines/interactions.json    the same for a run of the interactions
//   benchmarks/baselines/updates/<baseline>-<NNNN>.json   one per update, never edited
//                                             (compared with the base commit):
//                                             `{ baseline, sequence, previous, sha256, date,
//                                             version, reason }`
//
// Hashes are of the parsed JSON, so formatting a file does not change them.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The baselines that point at a results file of a measured run; each is named after its suite. */
export const RESULTS_BASELINES = ['timing', 'interactions'];
export const BASELINES = ['counts', ...RESULTS_BASELINES];
export const baselinePath = (name) => `benchmarks/baselines/${name}.json`;
export const UPDATES_DIR = 'benchmarks/baselines/updates';
export const updatePath = (name, sequence) =>
  `${UPDATES_DIR}/${name}-${String(sequence).padStart(4, '0')}.json`;

const readJson = (root, rel) => JSON.parse(readFileSync(join(root, rel), 'utf8'));

export const hashOf = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

/** The update records of one baseline, in file name order, each with its `path`. */
export function readUpdates(root, name) {
  const dir = join(root, UPDATES_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.startsWith(`${name}-`) && file.endsWith('.json'))
    .toSorted()
    .map((file) => ({
      path: `${UPDATES_DIR}/${file}`,
      ...readJson(root, `${UPDATES_DIR}/${file}`),
    }));
}

/**
 * What is wrong with one baseline and its records: a baseline that is not what the last record
 * says, or records that do not form one unbroken sequence. Empty when nothing is.
 * @returns {string[]}
 */
export function auditBaseline(root, name) {
  const updates = readUpdates(root, name);
  const problems = [];
  let previous = null;
  for (const [index, update] of updates.entries()) {
    const expected = updatePath(name, index + 1);
    if (update.path !== expected || update.sequence !== index + 1 || update.baseline !== name) {
      problems.push(`${update.path}: expected ${expected} with its own name and sequence number`);
    }
    if (update.previous !== previous) {
      problems.push(`${update.path}: "previous" does not match the update before it`);
    }
    if (typeof update.reason !== 'string' || update.reason.trim() === '') {
      problems.push(`${update.path}: "reason" is empty`);
    }
    previous = update.sha256;
  }
  const file = baselinePath(name);
  const current = existsSync(join(root, file)) ? hashOf(readJson(root, file)) : null;
  if (current !== previous) {
    problems.push(
      previous === null
        ? `${file} has no update record`
        : `${file} ${current === null ? 'is missing' : 'was changed'} without an update record; the last one is ${updates.at(-1).path}`
    );
  }
  return problems;
}

/**
 * The results file the baseline `name` points at, or `null` while there is none. Throws when the
 * file is not the one that was adopted.
 * @param {string} root
 * @param {'timing' | 'interactions'} name
 */
export function readResultsBaseline(root, name) {
  const file = baselinePath(name);
  if (!existsSync(join(root, file))) return null;
  const { results: path, sha256 } = readJson(root, file);
  if (!existsSync(join(root, path))) throw new Error(`${file} names ${path}, which does not exist`);
  const results = readJson(root, path);
  if (hashOf(results) !== sha256) throw new Error(`${path} was changed after ${file} adopted it`);
  return { path, results };
}
