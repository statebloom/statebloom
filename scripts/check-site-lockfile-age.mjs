#!/usr/bin/env node
// scripts/check-site-lockfile-age.mjs — the release-age cooldown for `site/`'s `npm ci`.
//
// `npm ci` installs `site/package-lock.json` as written: neither `--before` nor `min-release-age`
// is checked against a locked version, so the cooldown `pnpm-workspace.yaml` sets
// (`minimumReleaseAge`, in minutes, and `minimumReleaseAgeExclude`) has to be checked on the lock
// itself. This reads each locked registry version's publish time from the registry the lock's own
// `resolved` URLs point at and fails when one is inside the window, or has no publish time. The
// docs generator (`generateDocs`, scripts/lib/generated.mjs) runs it before every
// `npm ci`, so the `generated`, `pack` and `docs-site` jobs and a local `pnpm build:site` all
// install only versions at least `minimumReleaseAge` old.
//
// Usage (from any directory): `node scripts/check-site-lockfile-age.mjs`
// Exit: 0 every locked version is old enough; 1 one is not, or the registry could not be read.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  lockedRegistryPackages,
  lockReleaseAgeFailure,
  tooFreshLockedVersions,
} from './lib/publish.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Packuments in flight at once; the full metadata of a large package is several megabytes. */
const CONCURRENCY = 8;

/** The registry's `time` object (version to publish timestamp) for the package at `packument`. */
async function publishTimes(name, packument) {
  const response = await fetch(packument, { headers: { accept: 'application/json' } });
  if (!response.ok) {
    throw new Error(`${packument} answered HTTP ${response.status} for ${name}`);
  }
  const { time } = await response.json();
  return time ?? {};
}

try {
  const workspaceYaml = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const lock = JSON.parse(readFileSync(join(root, 'site', 'package-lock.json'), 'utf8'));
  const packages = lockedRegistryPackages(lock);
  const times = new Map();
  const queue = [...packages];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        try {
          times.set(next.packument, await publishTimes(next.name, next.packument));
        } catch (error) {
          throw new Error(
            `could not read the publish times of ${next.name}: ${error instanceof Error ? error.message : error}`,
            { cause: error }
          );
        }
      }
    })
  );
  const now = new Date();
  const fresh = tooFreshLockedVersions({ packages, publishTimes: times, workspaceYaml, now });
  if (fresh.length > 0) {
    console.error(`check-site-lockfile-age: ${lockReleaseAgeFailure(fresh, workspaceYaml, now)}`);
    process.exit(1);
  }
  console.log(
    `check-site-lockfile-age: ok (${packages.length} locked packages, every version past the cooldown)`
  );
} catch (error) {
  console.error(`check-site-lockfile-age: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
