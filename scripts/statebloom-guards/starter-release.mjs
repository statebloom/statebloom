#!/usr/bin/env node
// Every release of a package a new project gets is a release of `create-statebloom` too (ADR-0040,
// Decision 3). Versions are independent, so nothing else moves the starter: without its own release
// the published `create-statebloom` keeps the old `no-build.html` bundle and the old version ranges.
//
// The packages a new project gets are `@statebloom/view`, which `scripts/lib/vendor-view.mjs`
// bundles into the scaffold, every workspace package `template/package.json` or
// `template-app/package.json` names, and what those resolve at run time. A dependent is released
// only when something it depends on is, so a pending changeset for one of these names is what
// releases one of them. The guard fails when
//   - such a changeset is pending and none is pending for `create-statebloom`. Remedy: `pnpm
//     changeset`, pick `create-statebloom`;
//   - a range of a template package.json does not accept the workspace's version of the package, or
//     a file of a template pins another version of it (`<name>@1.2.3`, as the CDN address in the
//     README does). Remedy: `pnpm run version-packages`, which runs `changeset version` and then moves
//     both.
//
// Usage: node scripts/statebloom-guards/starter-release.mjs [--root <dir>]

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { readWorkspaceManifests } from '../lib/statebloom-publish.mjs';

export const STARTER = 'create-statebloom';

/** The package the scaffold carries a built copy of, besides the ones its manifests name. */
const VENDORED = '@statebloom/view';

const TEMPLATE_DIRS = [
  'packages/create-statebloom/template',
  'packages/create-statebloom/template-app',
];

/** A package name with an exact version after it, as a CDN address has it. */
const PIN = /(@[a-z0-9-]+\/[a-z0-9-]+|[a-z0-9-]+)@(\d+\.\d+\.\d+)/g;

export const RANGE_FIELDS = ['dependencies', 'devDependencies'];

/**
 * @typedef {import('../lib/statebloom-publish.mjs').Workspace} Workspace
 * @typedef {{ path: string, manifest: Record<string, any> }} Template
 * @typedef {{ file: string, releases: { name: string, bump: string }[] }} Changeset
 */

/**
 * @param {string} root
 * @returns {Template[]}
 */
export function readTemplates(root) {
  return TEMPLATE_DIRS.map((dir) => {
    const path = `${dir}/package.json`;
    return { path, manifest: JSON.parse(readFileSync(join(root, path), 'utf8')) };
  });
}

/**
 * The releases each pending changeset of `.changeset/` names.
 *
 * @param {string} root
 * @returns {Changeset[]}
 */
export function readChangesets(root) {
  const dir = join(root, '.changeset');
  return readdirSync(dir)
    .filter((file) => file.endsWith('.md') && file !== 'README.md')
    .map((file) => {
      const front = /^---\r?\n([\s\S]*?)^---\r?$/m.exec(readFileSync(join(dir, file), 'utf8'));
      if (front === null) throw new Error(`.changeset/${file} has no front matter.`);
      const releases = front[1]
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => {
          const entry = /^\s*(['"]?)([^'":]+)\1\s*:\s*(major|minor|patch|none)\s*$/.exec(line);
          if (entry === null) {
            throw new Error(`.changeset/${file}: cannot read the line ${JSON.stringify(line)}.`);
          }
          return { name: entry[2], bump: entry[3] };
        });
      return { file, releases };
    });
}

/**
 * The workspace packages a new project gets, the starter itself left out.
 *
 * @param {Workspace} workspace
 * @param {Template[]} templates
 * @returns {Set<string>}
 */
export function starterPackages(workspace, templates) {
  const found = new Set();
  const add = (name) => {
    const pkg = workspace.get(name);
    if (pkg === undefined || name === STARTER || found.has(name)) return;
    found.add(name);
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      for (const dependency of Object.keys(pkg.manifest[field] ?? {})) add(dependency);
    }
  };
  add(VENDORED);
  for (const { manifest } of templates) {
    for (const field of RANGE_FIELDS) Object.keys(manifest[field] ?? {}).forEach(add);
  }
  return found;
}

/**
 * Whether the caret range `range` (`^1.2.3`) holds `version`. Any other form of range throws: the
 * templates use no other, and a range this cannot read would pass unchecked.
 *
 * @param {string} range
 * @param {string} version
 */
export function caretAccepts(range, version) {
  const floor = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range);
  const at = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (floor === null || at === null) {
    throw new Error(`cannot compare the range ${range} with the version ${version}.`);
  }
  const [from, to] = [floor, at].map((match) => match.slice(1).map(Number));
  // A caret holds everything up to the next change of the first part that is not 0.
  const fixed = from[0] > 0 ? 1 : from[1] > 0 ? 2 : 3;
  if (from.slice(0, fixed).some((part, index) => part !== to[index])) return false;
  const differs = [0, 1, 2].find((index) => from[index] !== to[index]);
  return differs === undefined || to[differs] > from[differs];
}

/**
 * The template ranges that do not accept the workspace's version of the package they name.
 *
 * @param {Workspace} workspace
 * @param {Template[]} templates
 * @returns {{ path: string, field: string, name: string, range: string, version: string }[]}
 */
export function staleRanges(workspace, templates) {
  return templates.flatMap(({ path, manifest }) =>
    RANGE_FIELDS.flatMap((field) =>
      Object.entries(manifest[field] ?? {}).flatMap(([name, range]) => {
        const version = workspace.get(name)?.manifest.version;
        if (version === undefined || caretAccepts(range, version)) return [];
        return [{ path, field, name, range, version }];
      })
    )
  );
}

/**
 * The files of the templates that pin a version of a workspace package other than the workspace's,
 * each with its text moved to that version. `vendor/` is left out: the build writes it.
 *
 * @param {string} root
 * @param {Workspace} workspace
 */
export function stalePins(root, workspace) {
  return TEMPLATE_DIRS.flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, withFileTypes: true }).flatMap((entry) => {
      const path = relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/');
      if (!entry.isFile() || /\/(node_modules|vendor)\//.test(path)) return [];
      const pins = [];
      const moved = readFileSync(join(root, path), 'utf8').replaceAll(PIN, (pin, name, pinned) => {
        const version = workspace.get(name)?.manifest.version;
        if (version === undefined || version === pinned) return pin;
        pins.push({ name, pinned, version });
        return `${name}@${version}`;
      });
      return pins.length === 0 ? [] : [{ path, pins, moved }];
    })
  );
}

/**
 * The released starter packages, when the pending changesets release one of them and not the
 * starter.
 *
 * @param {Workspace} workspace
 * @param {Template[]} templates
 * @param {Changeset[]} changesets
 */
export function missingStarterChangeset(workspace, templates, changesets) {
  const releases = changesets.flatMap(({ file, releases: of }) =>
    of.filter(({ bump }) => bump !== 'none').map(({ name }) => ({ file, name }))
  );
  if (releases.some(({ name }) => name === STARTER)) return [];
  const carried = starterPackages(workspace, templates);
  return releases.filter(({ name }) => carried.has(name));
}

/**
 * Everything wrong with the starter's part of the next release, one sentence each.
 *
 * @param {string} root
 * @returns {string[]}
 */
export function starterReleaseFindings(root) {
  const workspace = readWorkspaceManifests(root);
  const templates = readTemplates(root);
  const findings = staleRanges(workspace, templates).map(
    ({ path, field, name, range, version }) =>
      `${path} \`${field}\` has ${name} at ${range}, which does not accept ${version}. ` +
      'Run `pnpm run version-packages`, or set the range.'
  );
  for (const { path, pins } of stalePins(root, workspace)) {
    for (const { name, pinned, version } of pins) {
      findings.push(
        `${path} pins ${name}@${pinned}, and the workspace has ${version}. ` +
          'Run `pnpm run version-packages`, or set the pin.'
      );
    }
  }
  const missing = missingStarterChangeset(workspace, templates, readChangesets(root));
  if (missing.length > 0) {
    const names = [...new Set(missing.map(({ name }) => name))].sort();
    findings.push(
      `Pending changesets release ${names.join(', ')}, which a new project gets, and none ` +
        `releases ${STARTER}, so the published starter would keep its old bundle and ranges. ` +
        `Add one with \`pnpm changeset\` (.changeset/${missing[0].file} is one of them).`
    );
  }
  return findings;
}

if (isEntryPoint(import.meta.url)) {
  const args = process.argv.slice(2);
  const [flag, dir] = args;
  if (args.length > 0 && (flag !== '--root' || !dir || args.length > 2)) {
    console.error('Usage: node scripts/statebloom-guards/starter-release.mjs [--root <dir>]');
    process.exit(2);
  }
  const root = resolve(dir ?? join(dirname(fileURLToPath(import.meta.url)), '../..'));
  const findings = starterReleaseFindings(root);
  for (const finding of findings) console.error(finding);
  if (findings.length > 0) process.exitCode = 1;
  else console.log('starter-release: create-statebloom is released with what it carries.');
}
