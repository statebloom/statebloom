#!/usr/bin/env node
// `pnpm run version-packages`: what a release does in place of a bare `changeset version`.
//   1. refuses while the starter would be left behind (scripts/statebloom-guards/starter-release.mjs);
//   2. `changeset version`;
//   3. moves each range of the two template package.json files that no longer accepts the version
//      of its package to `^<version>`, and each exact pin of a package in a template file to its
//      version;
//   4. updates pnpm-lock.yaml for the new ranges;
//   5. builds `create-statebloom` and what it builds from, so `template/vendor/` holds the bundle
//      of the new versions (a publish builds it again in `prepack`).
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWorkspaceManifests } from './lib/statebloom-publish.mjs';
import {
  readTemplates,
  STARTER,
  stalePins,
  staleRanges,
  starterReleaseFindings,
} from './statebloom-guards/starter-release.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function run(args) {
  const result = spawnSync('pnpm', args, { cwd: repoRoot, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`\`pnpm ${args.join(' ')}\` failed.`);
}

function moveTemplateVersions() {
  const workspace = readWorkspaceManifests(repoRoot);
  for (const { path, moved } of stalePins(repoRoot, workspace)) {
    writeFileSync(join(repoRoot, path), moved);
    console.log(`[version] ${path}: moved the pinned versions`);
  }
  // Read after the pins: a package.json may hold both.
  const templates = readTemplates(repoRoot);
  const stale = staleRanges(workspace, templates);
  for (const { path, manifest } of templates) {
    const moved = stale.filter((entry) => entry.path === path);
    if (moved.length === 0) continue;
    for (const { field, name, version } of moved) manifest[field][name] = `^${version}`;
    writeFileSync(join(repoRoot, path), `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`[version] ${path}: ${moved.map((m) => `${m.name} ^${m.version}`).join(', ')}`);
  }
}

const findings = starterReleaseFindings(repoRoot);
if (findings.length > 0) {
  for (const finding of findings) console.error(finding);
  process.exit(1);
}
run(['changeset', 'version']);
moveTemplateVersions();
// A new peer range on a workspace package leaves the lockfile behind, and CI installs it frozen.
run(['install', '--no-frozen-lockfile']);
run(['--filter', `${STARTER}...`, 'run', 'build']);
