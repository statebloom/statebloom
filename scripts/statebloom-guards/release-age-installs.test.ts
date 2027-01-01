// The release-age rule outside the pack checks: the cooldown the scaffold template's
// `pnpm-workspace.yaml` ships (the create-statebloom smoke installs with it), and the check that
// every version `site/package-lock.json` locks is old enough when `npm ci` installs it. Both read
// this repository's `pnpm-workspace.yaml`, the one place the cooldown and its exclusions are
// written, through scripts/lib/publish.mjs.

import { type PathLike, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateDocs } from '../lib/generated.mjs';
import {
  lockedRegistryPackages,
  lockReleaseAgeFailure,
  releaseCooldownExclusions,
  releaseCooldownMinutes,
  tooFreshLockedVersions,
} from '../lib/publish.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const WORKSPACE_YAML = [
  'packages:',
  "  - 'packages/*'",
  '',
  'minimumReleaseAge: 10080',
  'minimumReleaseAgeStrict: true',
  'minimumReleaseAgeExclude: []',
  '',
].join('\n');

const NOW = new Date('2026-03-10T12:00:00.000Z');
const NPM = 'https://registry.npmjs.org';

describe('the scaffold template pnpm-workspace.yaml', () => {
  const read = (path: string) => readFileSync(join(REPO_ROOT, path), 'utf8');
  const template = read('packages/create-statebloom/template/pnpm-workspace.yaml');

  it('carries the repository cooldown, strict, so a too-fresh range fails naming its package', () => {
    expect(releaseCooldownMinutes(template)).toBe(
      releaseCooldownMinutes(read('pnpm-workspace.yaml'))
    );
    expect(template).toMatch(/^minimumReleaseAgeStrict: true$/m);
    expect(template).toMatch(/^minimumReleaseAgeIgnoreMissingTime: false$/m);
  });

  it('exempts only the @statebloom/* scope, which the project installs at first release', () => {
    expect(releaseCooldownExclusions(template)).toEqual(['@statebloom/*']);
  });
});

describe('the versions a package-lock.json locks', () => {
  const lock = {
    packages: {
      '': { name: 'site', dependencies: { astro: '7.4.7' } },
      'node_modules/astro': {
        version: '7.4.7',
        resolved: `${NPM}/astro/-/astro-7.4.7.tgz`,
      },
      'node_modules/astro/node_modules/@scope/dep': {
        version: '1.2.3',
        resolved: `${NPM}/@scope/dep/-/dep-1.2.3.tgz`,
      },
      'node_modules/dep': {
        version: '2.0.0',
        resolved: `${NPM}/@scope/dep/-/dep-2.0.0.tgz`,
      },
      'node_modules/alias': {
        name: 'real',
        version: '3.0.0',
        resolved: `${NPM}/real/-/real-3.0.0.tgz`,
      },
      'node_modules/local': { resolved: '../local', link: true },
      'node_modules/gitdep': { version: '1.0.0', resolved: 'git+ssh://git@github.com/o/r.git#abc' },
      'node_modules/bundled': { version: '1.0.0', inBundle: true },
    },
  };

  it('are the registry ones, grouped by package, with the packument they come from', () => {
    expect(lockedRegistryPackages(lock)).toEqual([
      { name: 'astro', packument: `${NPM}/astro`, versions: ['7.4.7'] },
      { name: '@scope/dep', packument: `${NPM}/@scope/dep`, versions: ['1.2.3', '2.0.0'] },
      { name: 'real', packument: `${NPM}/real`, versions: ['3.0.0'] },
    ]);
  });

  const times = new Map<string, Record<string, string>>([
    [`${NPM}/astro`, { '7.4.7': '2026-03-03T12:00:00.000Z' }],
    [
      `${NPM}/@scope/dep`,
      { '1.2.3': '2026-01-01T00:00:00.000Z', '2.0.0': '2026-03-05T00:00:00.000Z' },
    ],
    [`${NPM}/real`, { '3.0.0': '2026-03-10T00:00:00.000Z' }],
  ]);
  const packages = lockedRegistryPackages(lock);

  it('are too fresh when published after exactly the cooldown before now', () => {
    // astro was published exactly seven days ago: old enough. 2.0.0 and 3.0.0 are not.
    expect(
      tooFreshLockedVersions({
        packages,
        publishTimes: times,
        workspaceYaml: WORKSPACE_YAML,
        now: NOW,
      })
    ).toEqual([
      { name: '@scope/dep', version: '2.0.0', published: '2026-03-05T00:00:00.000Z' },
      { name: 'real', version: '3.0.0', published: '2026-03-10T00:00:00.000Z' },
    ]);
    const ninety = WORKSPACE_YAML.replace('10080', '90');
    expect(
      tooFreshLockedVersions({ packages, publishTimes: times, workspaceYaml: ninety, now: NOW })
    ).toEqual([]);
    const oneDay = WORKSPACE_YAML.replace('10080', '1440');
    expect(
      tooFreshLockedVersions({ packages, publishTimes: times, workspaceYaml: oneDay, now: NOW })
    ).toEqual([{ name: 'real', version: '3.0.0', published: '2026-03-10T00:00:00.000Z' }]);
  });

  it('are refused when the registry has no publish time for them', () => {
    const missing = new Map([...times, [`${NPM}/astro`, {}]]);
    expect(
      tooFreshLockedVersions({
        packages: packages.slice(0, 1),
        publishTimes: missing,
        workspaceYaml: WORKSPACE_YAML,
        now: NOW,
      })
    ).toEqual([{ name: 'astro', version: '7.4.7', published: undefined }]);
  });

  it('skip the packages the workspace excludes, by name or pattern', () => {
    const fresh = new Map([[`${NPM}/real`, { '3.0.0': '2026-03-10T00:00:00.000Z' }]]);
    const only = packages.slice(2);
    for (const entry of ['real', "'re*'", '"*"']) {
      const yaml = WORKSPACE_YAML.replace(
        'minimumReleaseAgeExclude: []',
        `minimumReleaseAgeExclude:\n  - ${entry}`
      );
      expect(
        tooFreshLockedVersions({
          packages: only,
          publishTimes: fresh,
          workspaceYaml: yaml,
          now: NOW,
        }),
        entry
      ).toEqual([]);
    }
    const other = WORKSPACE_YAML.replace(
      'minimumReleaseAgeExclude: []',
      'minimumReleaseAgeExclude:\n  - other'
    );
    expect(
      tooFreshLockedVersions({
        packages: only,
        publishTimes: fresh,
        workspaceYaml: other,
        now: NOW,
      })
    ).toHaveLength(1);
  });

  it('skip only the versions an exclusion names', () => {
    const versions = (entry: string) =>
      tooFreshLockedVersions({
        packages,
        publishTimes: times,
        workspaceYaml: WORKSPACE_YAML.replace(
          'minimumReleaseAgeExclude: []',
          `minimumReleaseAgeExclude:\n  - ${entry}`
        ),
        now: NOW,
      }).map(({ name, version }) => `${name}@${version}`);
    const both = ['@scope/dep@2.0.0', 'real@3.0.0'];
    expect(versions('real@3.0.0')).toEqual(['@scope/dep@2.0.0']);
    expect(versions("'@scope/dep@2.0.0'")).toEqual(['real@3.0.0']);
    expect(versions('real@2.9.0 || 3.0.0')).toEqual(['@scope/dep@2.0.0']);
    // Another version of the package, or a version that only starts the same, is not exempt.
    expect(versions('real@2.9.0')).toEqual(both);
    expect(versions('real@3.0.01')).toEqual(both);
    expect(versions("'@scope/dep@1.2.3'")).toEqual(both);
  });

  it('are reported with each package, its version and the way out', () => {
    const message = lockReleaseAgeFailure(
      [
        { name: 'real', version: '3.0.0', published: '2026-03-09T00:00:00.000Z' },
        { name: 'astro', version: '7.4.7', published: undefined },
      ],
      WORKSPACE_YAML,
      NOW
    );
    expect(message).toContain('real@3.0.0 (published 2026-03-09T00:00:00.000Z)');
    expect(message).toContain('astro@7.4.7 (no publish time in the registry)');
    expect(message).toContain('2026-03-03T12:00:00.000Z');
    expect(message).toMatch(/older version/);
    expect(message).toMatch(/not lower `minimumReleaseAge`/);
  });
});

describe('the docs generator install', () => {
  const run =
    (calls: string[], failing?: string) => (command: string, args: string[], cwd: string) => {
      const call = `${command} ${args.map((arg) => arg.replace(REPO_ROOT, '<root>')).join(' ')} @${cwd.replace(REPO_ROOT, '<root>')}`;
      calls.push(call);
      if (failing !== undefined && call.includes(failing)) throw new Error(`${call} failed`);
    };
  const installed = (path: PathLike) =>
    !String(path).endsWith(join('node_modules', 'typescript', 'package.json'));

  it('checks the lockfile before `npm ci`, then installs', () => {
    const calls: string[] = [];
    generateDocs({ root: REPO_ROOT, run: run(calls), exists: installed });
    expect(calls).toEqual([
      'node <root>/scripts/check-site-lockfile-age.mjs @<root>',
      'npm ci @<root>/site',
      'npm run gen:api @<root>/site',
      'npm run gen:counts @<root>/site',
    ]);
  });

  it('installs nothing when the lockfile holds a version that is too fresh', () => {
    const calls: string[] = [];
    expect(() =>
      generateDocs({
        root: REPO_ROOT,
        run: run(calls, 'check-site-lockfile-age'),
        exists: installed,
      })
    ).toThrow(/check-site-lockfile-age/);
    expect(calls.some((call) => call.startsWith('npm'))).toBe(false);
  });

  it('checks nothing when site/ is already installed', () => {
    const calls: string[] = [];
    generateDocs({ root: REPO_ROOT, run: run(calls), exists: () => true });
    expect(calls).toEqual(['npm run gen:api @<root>/site', 'npm run gen:counts @<root>/site']);
  });
});
