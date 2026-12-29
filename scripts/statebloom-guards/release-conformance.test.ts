// `pnpm release` and the conformance records: a real publish refuses while an entry is stale or
// missing, and a dry run reports it and goes on. The release script runs as a process in a small
// repository, with a `pnpm` that does nothing.
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PUBLIC_PACKAGES, readWorkspaceManifests } from '../lib/statebloom-publish.mjs';
import {
  record,
  removeRepositories,
  repository,
  validEntries,
  write,
} from './conformance-fixture.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

afterAll(removeRepositories);

function release(root: string, ...args: string[]) {
  for (const dir of [
    'conformance',
    'lib',
    'screen-reader',
    'statebloom-guards/starter-release.mjs',
    'statebloom-release.mjs',
  ]) {
    cpSync(join(REPO_ROOT, 'scripts', dir), join(root, 'scripts', dir), { recursive: true });
  }
  cpSync(join(REPO_ROOT, 'site/scripts/lib'), join(root, 'site/scripts/lib'), { recursive: true });
  cpSync(join(REPO_ROOT, 'pnpm-workspace.yaml'), join(root, 'pnpm-workspace.yaml'));
  for (const { dir } of readWorkspaceManifests(REPO_ROOT).values()) {
    cpSync(join(REPO_ROOT, dir, 'package.json'), join(root, dir, 'package.json'));
  }
  // The release also reads the starter's templates and the pending changesets: here, none.
  for (const dir of ['template', 'template-app']) {
    const path = join('packages/create-statebloom', dir);
    cpSync(join(REPO_ROOT, path), join(root, path), {
      recursive: true,
      filter: (source) => !source.endsWith('node_modules'),
    });
  }
  write(root, '.changeset/README.md', '');
  write(root, 'bin/pnpm', '#!/bin/sh\nexit 0\n');
  chmodSync(join(root, 'bin/pnpm'), 0o755);
  const { GITHUB_ACTIONS: _ci, ...env } = process.env;
  const { status, stderr, stdout } = spawnSync(
    process.execPath,
    [join(root, 'scripts/statebloom-release.mjs'), ...args],
    { encoding: 'utf8', env: { ...env, PATH: `${join(root, 'bin')}${delimiter}${env.PATH}` } }
  );
  return { out: stdout + stderr, status };
}

/** A repository with a record of older code when `stale`, and of the current code otherwise. */
function withRecord(stale: boolean): string {
  const root = repository();
  record(root, validEntries(root));
  if (stale) write(root, 'packages/ui/src/tone.ts', "export const tone = 'warning';\n");
  return root;
}

const FINDING = 'conformance of badge: 12 screen reader entries are about older code';

describe('the conformance step of a release', () => {
  it.each([['a publish'], ['--pack-only', 'out'], ['--publish-packed', 'out']])(
    'refuses %s while evidence is stale, before anything is built',
    (...args) => {
      const result = release(withRecord(true), ...args.filter((arg) => arg !== 'a publish'));
      expect(result).toMatchObject({ out: expect.stringContaining(FINDING), status: 1 });
      expect(result.out).toContain('FAILED at step "conformance"');
      expect(result.out).not.toContain('pack:check');
    }
  );

  it('refuses while a section has no record', () => {
    expect(release(repository())).toMatchObject({
      out: expect.stringContaining('has no conformance record'),
      status: 1,
    });
  });

  it('goes on with current evidence', () => {
    const { out } = release(withRecord(false), '--publish-packed', 'out');
    expect(out).not.toContain('"conformance"');
    expect(out).toContain('FAILED at step "publish-plan"');
  });

  it('reports stale evidence in a dry run without failing', () => {
    const { out, status } = release(withRecord(true), '--dry-run');
    expect(status, out).toBe(0);
    expect(out).toContain(`dry run passed for ${PUBLIC_PACKAGES.length} packages`);
    expect(out).toContain(FINDING);
  });
});
