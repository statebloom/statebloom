// scripts/lib/scratch-dir-retention.mjs
//
// Two gate scripts (`create-statebloom-smoke.mjs`, `statebloom-pack-check.mjs`) create a scratch directory
// under `os.tmpdir()` via `mkdtemp`, and on failure preserve it, printing the path so a failed build/bundle can be inspected post-mortem. A failure you cannot
// inspect costs more than some disk. A later successful run creates and cleans up its own scratch
// dir and never touches an earlier failure's, and each preserved directory holds a full package
// build, so without a sweep they accumulate without bound.
//
// Retention is count-based, not age-based:
//
//   - Age-based ("sweep anything older than N days") does not guarantee the invariant that
//     matters: it can delete the most recent failure. Fail twice today, then do not run the gate
//     again for a fortnight, and an "older than 7 days" sweep takes both directories, including the
//     newest, which is the one someone still needs for post-mortem.
//   - A manual "clear on demand" recipe relies on someone remembering to run it.
//   - Count-based retention (keep the N most recent, by mtime, remove the rest) guarantees the
//     invariant unconditionally: the most recently created/modified matching directory is always
//     within the top N and is never a removal candidate, however much wall-clock time has passed.
//
// Safety rests on prefix scoping. Each caller owns a unique `mkdtemp` prefix. `sweepPreservedScratchDirs` only considers directory entries
// whose name starts with the exact prefix it is called with, and never enumerates or reasons about
// anything else under `root`. Getting this wrong would delete unrelated processes' temp
// directories, so an empty or missing prefix is rejected rather than matching everything.
//
// Call this before creating the new run's own scratch directory (before `mkdtemp`), so a
// just-failed run's directory, the newest matching entry at that point, is never a removal
// candidate for the run that is about to create a new sibling.

import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** Default number of matching scratch directories to retain, most-recent first. */
export const DEFAULT_RETAIN_COUNT = 3;

/**
 * Reclaim old preserved scratch directories under `root` whose name starts with `prefix`, keeping
 * the `retainCount` most recently modified (by `mtimeMs`) and removing the rest.
 *
 * @param {object} options
 * @param {string} options.prefix - The exact `mkdtemp` prefix this caller uses. Required and must
 *   be non-empty: an empty prefix would match every entry in `root`.
 * @param {string} options.root - Directory to scan for matching siblings (callers pass
 *   `os.tmpdir()`). A `root` that does not exist is treated as "nothing to sweep", not an error.
 * @param {number} [options.retainCount] - How many of the most recent matching directories to
 *   keep. Must be at least 1, so the newest matching directory (the one a just-failed run
 *   preserved) is never removed by a subsequent sweep. Defaults to `DEFAULT_RETAIN_COUNT`.
 * @returns {Promise<{ removed: string[]; kept: string[] }>} Absolute paths removed and kept.
 */
export async function sweepPreservedScratchDirs({
  prefix,
  root,
  retainCount = DEFAULT_RETAIN_COUNT,
}) {
  if (typeof prefix !== 'string' || prefix.length === 0) {
    throw new Error(
      'sweepPreservedScratchDirs requires a non-empty `prefix` — an empty prefix would match every ' +
        'entry under `root`, which is the one genuinely dangerous failure mode this sweep must avoid.'
    );
  }
  if (typeof root !== 'string' || root.length === 0) {
    throw new Error('sweepPreservedScratchDirs requires a non-empty `root`.');
  }
  if (!Number.isInteger(retainCount) || retainCount < 1) {
    throw new Error(
      `sweepPreservedScratchDirs requires an integer retainCount >= 1 (got ${JSON.stringify(retainCount)}) — ` +
        'a value below 1 could remove the most recently preserved directory, defeating the whole ' +
        'point of preserving it.'
    );
  }

  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return { removed: [], kept: [] };
    }
    throw error;
  }

  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!entry.name.startsWith(prefix)) continue;
    const fullPath = join(root, entry.name);
    const info = await stat(fullPath);
    candidates.push({ path: fullPath, mtimeMs: info.mtimeMs });
  }

  // Most recently modified first, so `slice(0, retainCount)` keeps the newest and
  // `slice(retainCount)` names exactly the removal candidates, oldest to newest within that tail.
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const kept = candidates.slice(0, retainCount).map((candidate) => candidate.path);
  const toRemove = candidates.slice(retainCount);

  for (const candidate of toRemove) {
    await rm(candidate.path, { recursive: true, force: true });
  }

  return { removed: toRemove.map((candidate) => candidate.path), kept };
}
