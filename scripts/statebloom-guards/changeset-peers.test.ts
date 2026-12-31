// What `pnpm changeset version` makes of the packages with a peer on `@statebloom/view` or
// `@statebloom/store`, by the repository's own `.changeset/config.json` and manifests (ADR-0040,
// Decision 3). A copy of them in a temporary workspace gets one changeset and the real command, with
// the `private` flags off, as they are at a release.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { readWorkspaceManifests } from '../lib/publish.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const VIEW = '@statebloom/view';
const STORE = '@statebloom/store';

interface Manifest {
  name: string;
  peerDependencies?: Record<string, string>;
  private?: boolean;
  version: string;
}

const scratch = mkdtempSync(join(tmpdir(), 'statebloom-changeset-'));
afterAll(() => rmSync(scratch, { force: true, recursive: true }));

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const manifests = [...readWorkspaceManifests(REPO_ROOT).values()]
  .filter(({ dir }) => dir.startsWith('packages/'))
  .map(({ dir }) => ({
    dir,
    manifest: readJson(join(REPO_ROOT, dir, 'package.json')) as Manifest,
  }));
const dependentsOf = (peer: string): string[] =>
  manifests
    .filter(({ manifest }) => manifest.peerDependencies?.[peer] !== undefined)
    .map(({ manifest }) => manifest.name);
const dependents = dependentsOf(VIEW);
const before = Object.fromEntries(
  manifests.map(({ manifest }) => [manifest.name, manifest.version])
);
const nextMinor = (version: string): string => {
  const [major, minor] = version.split('.').map(Number);
  return `${major}.${(minor ?? 0) + 1}.0`;
};

/** The version of each package after a release of `bumps`, with its range on `peer` if it has one. */
function released(
  name: string,
  bumps: Record<string, string>,
  peer = VIEW
): Record<string, string[]> {
  const root = join(scratch, name);
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write('package.json', JSON.stringify({ name: 'root', private: true, version: '0.0.0' }));
  write('pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  const config = readJson(join(REPO_ROOT, '.changeset/config.json')) as object;
  // The changelog of the copy is not read, so it needs no formatter.
  write('.changeset/config.json', JSON.stringify({ ...config, format: false }));
  const front = Object.entries(bumps).map(([of, bump]) => `'${of}': ${bump}`);
  write('.changeset/change.md', ['---', ...front, '---', '', 'A change.', ''].join('\n'));
  for (const { dir, manifest } of manifests) {
    write(`${dir}/package.json`, JSON.stringify({ ...manifest, private: false }));
  }
  const bin = join(REPO_ROOT, 'node_modules/@changesets/cli/bin.js');
  const run = spawnSync(process.execPath, [bin, 'version'], { cwd: root, encoding: 'utf8' });
  expect(run.status, run.stdout + run.stderr).toBe(0);
  return Object.fromEntries(
    manifests.map(({ dir }) => {
      const {
        name: of,
        peerDependencies,
        version,
      } = readJson(join(root, dir, 'package.json')) as Manifest;
      const range = peerDependencies?.[peer];
      return [of, range === undefined ? [version] : [version, range]];
    })
  );
}

describe('a release of @statebloom/view', () => {
  it('has the dependents the group of the config names', () => {
    expect(dependents.toSorted()).toEqual([
      '@statebloom/devtools',
      '@statebloom/router',
      '@statebloom/template-check',
      '@statebloom/ui',
      '@statebloom/vite-plugin',
    ]);
  });

  it('with a minor gives each dependent a minor, with the new peer range', () => {
    const after = released('minor', { [VIEW]: 'minor' });
    const group = [VIEW, ...dependents].map((name) => before[name] ?? '');
    const highest = group.toSorted((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
    const version = nextMinor(highest ?? '');
    expect(after[VIEW]).toEqual([version]);
    for (const name of dependents) {
      expect(after[name], name).toEqual([version, `workspace:^${version}`]);
    }
    // No other package follows it.
    expect(after['@statebloom/core']).toEqual([before['@statebloom/core']]);
  });

  it('with a patch releases no dependent, and a minor of a dependent does not release view', () => {
    const patched = released('patch', { [VIEW]: 'patch' });
    for (const name of dependents) expect(patched[name]?.[0], name).toBe(before[name]);
    const ui = released('ui', { '@statebloom/ui': 'minor' });
    expect(ui['@statebloom/ui']?.[0]).toBe(nextMinor(before['@statebloom/ui'] ?? ''));
    expect(ui[VIEW]).toEqual([before[VIEW]]);
  });
});

describe('a release of @statebloom/store', () => {
  const devtools = '@statebloom/devtools';

  it('has devtools as its one dependent', () => {
    expect(dependentsOf(STORE)).toEqual([devtools]);
  });

  it('with a minor gives devtools a minor, with the new peer range', () => {
    const after = released('store-minor', { [STORE]: 'minor' }, STORE);
    const highest = [before[STORE] ?? '', before[devtools] ?? '']
      .toSorted((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .at(-1);
    const version = nextMinor(highest ?? '');
    expect(after[STORE]).toEqual([version]);
    expect(after[devtools]).toEqual([version, `workspace:^${version}`]);
    expect(after[VIEW]).toEqual([before[VIEW]]);
  });

  it('with a patch releases no new devtools', () => {
    const after = released('store-patch', { [STORE]: 'patch' }, STORE);
    expect(after[devtools]?.[0]).toBe(before[devtools]);
  });
});
