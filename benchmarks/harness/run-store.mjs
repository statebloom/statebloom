// benchmarks/harness/run-store.mjs — an unfinished run on disk, so that an interrupted run continues.

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { UsageError } from '../../scripts/statebloom-guards/lib.mjs';

export const writeJson = (file, data) => writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);

/**
 * The run in `dir`: its `header` (`run.json`: identity, shuffle seed, start, preflight facts) and the
 * units already `done` (`units.jsonl`, appended after each unit, so an interruption loses only the
 * unit in progress). An unfinished run continues only when `identity`, everything that has to be
 * equal for its samples to be comparable, is unchanged; `restart` discards it.
 * @param {string} dir
 * @param {Record<string, unknown>} identity
 * @param {{ restart: boolean }} options
 */
export function openRun(dir, identity, { restart }) {
  const headerFile = join(dir, 'run.json');
  const unitsFile = join(dir, 'units.jsonl');
  let header;
  let done = [];
  if (existsSync(headerFile) && !restart) {
    header = JSON.parse(readFileSync(headerFile, 'utf8'));
    const changed = Object.keys(identity).filter(
      (key) => JSON.stringify(header.identity[key]) !== JSON.stringify(identity[key])
    );
    if (changed.length > 0) {
      throw new UsageError(
        `the unfinished run differs from this one in: ${changed.join(', ')}. Restore that to continue it, or pass --restart to discard it.`
      );
    }
    if (existsSync(unitsFile)) {
      const lines = readFileSync(unitsFile, 'utf8').split('\n').filter(Boolean);
      done = lines.map((line) => JSON.parse(line));
    }
  } else {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const now = new Date();
    header = {
      identity,
      seed: now.getTime() % 2 ** 32,
      startedAt: now.toISOString(),
      preflight: [],
    };
    writeJson(headerFile, header);
  }
  return {
    header,
    done,
    recordPreflight(facts) {
      header.preflight.push(facts);
      writeJson(headerFile, header);
    },
    recordUnit(unit) {
      appendFileSync(unitsFile, `${JSON.stringify(unit)}\n`);
      done.push(unit);
    },
  };
}
