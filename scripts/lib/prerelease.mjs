// scripts/lib/prerelease.mjs
//
// The prereleases of 0.1.0 (ADR-0040, Decision 4). `pnpm release --prerelease <n>` packs the workspace
// as `0.1.0-next.<n>`. The repository stays at 0.1.0: the version is written into the checkout before
// the build and taken out again after it, so no commit holds it and `changeset version`, which would
// use up the pending changesets and raise the packages past 0.1.0, never runs.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SITE_URL } from '../../site/scripts/lib/site-url.mjs';
import { readTemplates, RANGE_FIELDS, stalePins } from '../statebloom-guards/starter-release.mjs';
import {
  FIRST_RELEASE,
  PRERELEASE_TAG,
  PUBLIC_PACKAGES,
  readWorkspaceManifests,
  stampWebTypesVersion,
} from './publish.mjs';

/** Where `@statebloom/view` keeps its own version for the browser, which has no package.json. */
const RUNTIME_VERSION_FILE = 'packages/view/src/duplicate-runtime-check.ts';

/** The packages that register elements, which the conformance records are about. */
const ELEMENT_PACKAGES = new Set(['@statebloom/view', '@statebloom/ui']);

const DEPENDENCY_FIELDS = [
  'dependencies',
  'optionalDependencies',
  'peerDependencies',
  'devDependencies',
];

/** The first release as a README names it, with the caret of a range. */
const NAMED_VERSION = new RegExp(
  String.raw`\^?\b${FIRST_RELEASE.replaceAll('.', String.raw`\.`)}\b(?!-)`,
  'g'
);

/**
 * @typedef {{ incomplete: number, total: number }} EvidenceCount
 *   How many of the components have a conformance finding that would block 0.1.0.
 */

/**
 * What the README of a package says at its top in a prerelease.
 *
 * @param {string} name
 * @param {string} version
 * @param {EvidenceCount} evidence
 */
function notice(name, version, { incomplete, total }) {
  const lines = [
    `> **Prerelease \`${version}\`.** Any prerelease may break the one before it, and no changelog says what`,
    `> changed. Install the StateBloom packages by this exact version, all of them at the same one.`,
  ];
  if (ELEMENT_PACKAGES.has(name) && incomplete > 0) {
    lines.push(
      '>',
      `> The evidence on accessibility is incomplete. For ${incomplete} of the ${total} components a check is missing,`,
      `> has failed or was made on older code. ${FIRST_RELEASE} waits until each is repeated, or the project's owner`,
      `> has accepted what it found. [Results for each component](${SITE_URL}/conformance/).`
    );
  }
  return lines.join('\n');
}

/**
 * Writes `version` into the checkout at `root`, wherever a package says which version it is or needs:
 *   - the version of every public package;
 *   - every `workspace:` range between packages, as that exact version. A caret range would accept the next
 *     prerelease, which may break this one;
 *   - the ranges and pins of the two `create-statebloom` templates, exact for the same reason;
 *   - `RUNTIME_VERSION` of `@statebloom/view`, and web-types.json, which `prepack` would stamp;
 *   - the READMEs, which also get the notice above.
 *
 * @param {string} root
 * @param {string} version
 * @param {EvidenceCount} evidence
 * @returns {() => void} Puts every file back as it was.
 */
export function stagePrerelease(root, version, evidence) {
  /** @type {Map<string, string>} */
  const originals = new Map();
  /** @param {string} path @param {(text: string) => string} change */
  const edit = (path, change) => {
    const text = readFileSync(join(root, path), 'utf8');
    if (!originals.has(path)) originals.set(path, text);
    writeFileSync(join(root, path), change(text));
  };
  const restore = () => {
    for (const [path, text] of originals) writeFileSync(join(root, path), text);
  };

  try {
    const workspace = readWorkspaceManifests(root);
    for (const name of PUBLIC_PACKAGES) {
      const pkg = workspace.get(name);
      if (pkg === undefined) continue; // the publish closure names it
      const { dir, manifest } = pkg;
      for (const field of DEPENDENCY_FIELDS) {
        for (const [dependency, range] of Object.entries(manifest[field] ?? {})) {
          if (range.startsWith('workspace:')) manifest[field][dependency] = `workspace:${version}`;
        }
      }
      manifest.version = version;
      edit(`${dir}/package.json`, () => `${JSON.stringify(manifest, null, 2)}\n`);
      const webTypes = manifest['web-types'];
      if (webTypes !== undefined) {
        edit(join(dir, webTypes), (text) => stampWebTypesVersion(text, version));
      }
      const readme = `${dir}/README.md`;
      if (!existsSync(join(root, readme))) continue;
      edit(readme, (text) => {
        const [heading, ...rest] = text.replaceAll(NAMED_VERSION, version).split('\n');
        return [heading, '', notice(name, version, evidence), ...rest].join('\n');
      });
    }

    const staged = readWorkspaceManifests(root);
    for (const { path, moved } of stalePins(root, staged)) edit(path, () => moved);
    // Read after the pins: a package.json may hold both.
    for (const { path, manifest } of readTemplates(root)) {
      for (const field of RANGE_FIELDS) {
        for (const name of Object.keys(manifest[field] ?? {})) {
          if (staged.has(name)) manifest[field][name] = version;
        }
      }
      edit(path, () => `${JSON.stringify(manifest, null, 2)}\n`);
    }

    edit(RUNTIME_VERSION_FILE, (text) => {
      const line = `RUNTIME_VERSION = '${FIRST_RELEASE}'`;
      if (!text.includes(line)) throw new Error(`${RUNTIME_VERSION_FILE} has no \`${line}\`.`);
      return text.replace(line, `RUNTIME_VERSION = '${version}'`);
    });
  } catch (error) {
    restore();
    throw error;
  }
  return restore;
}

/**
 * Sets the npm tag of every package in the plan that `changeset pack` wrote into `dir`. That command has
 * no option for the tag and writes `latest`.
 *
 * @param {string} dir
 */
export function tagPackedPrerelease(dir) {
  const path = join(dir, 'publish-plan.json');
  const file = JSON.parse(readFileSync(path, 'utf8'));
  for (const entry of file.plan.flat()) {
    if (entry.kind === 'publish') entry.tag = PRERELEASE_TAG;
  }
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
}
