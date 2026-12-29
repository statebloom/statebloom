// A release of anything a new project gets is a release of create-statebloom (ADR-0040, Decision 3):
// the guard, run as a process against a planted tree, and the set of packages it reads off this one.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { readWorkspaceManifests } from '../lib/statebloom-publish.mjs';
import { caretAccepts, readTemplates, starterPackages } from './starter-release.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'statebloom-starter-'));
afterAll(() => rmSync(scratch, { force: true, recursive: true }));

let count = 0;

/**
 * Runs the guard over a tree where `view` bundles `observe`, the template pins `view`, and
 * `boundaries` reaches no new project.
 */
function guard(changesets: string[], viewVersion = '0.1.0', readme = '') {
  count += 1;
  const root = join(scratch, `${count}`);
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const manifest = (dir: string, json: object): void =>
    write(`packages/${dir}/package.json`, JSON.stringify(json));
  write('pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  manifest('view', {
    name: '@statebloom/view',
    version: viewVersion,
    dependencies: { '@statebloom/observe': 'workspace:*' },
  });
  manifest('observe', { name: '@statebloom/observe', version: '0.1.0' });
  manifest('boundaries', { name: '@statebloom/boundaries', version: '0.1.0' });
  manifest('create-statebloom', { name: 'create-statebloom', version: '0.1.0' });
  manifest('create-statebloom/template', { dependencies: { '@statebloom/view': '^0.1.0' } });
  manifest('create-statebloom/template-app', {});
  write('packages/create-statebloom/template/README.md', readme);
  write('.changeset/README.md', '# Changesets\n');
  changesets.forEach((front, index) => {
    write(`.changeset/change-${index}.md`, `---\n${front}\n---\n\nA change.\n`);
  });
  const result = spawnSync(process.execPath, [join(HERE, 'starter-release.mjs'), '--root', root], {
    encoding: 'utf8',
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

describe('starter-release', () => {
  it.each([
    ['the package the starter bundles and pins', "'@statebloom/view': minor", '@statebloom/view'],
    ['a package the bundle reaches', '"@statebloom/observe": patch', '@statebloom/observe'],
  ])('fails on a changeset of %s with none of the starter', (_, front, name) => {
    const result = guard([front]);
    expect(result.status, result.out).toBe(1);
    expect(result.out).toContain(`release ${name},`);
  });

  it('passes with one of the starter, and for a package no new project gets', () => {
    for (const changesets of [
      ["'@statebloom/view': minor", 'create-statebloom: patch'],
      ["'@statebloom/boundaries': minor"],
      [],
    ]) {
      const result = guard(changesets);
      expect(result.status, result.out).toBe(0);
    }
  });

  it('fails on a template range that does not accept the version', () => {
    const result = guard([], '0.2.0');
    expect(result.status, result.out).toBe(1);
    expect(result.out).toContain('^0.1.0, which does not accept 0.2.0');
  });

  it('fails on a file of a template that pins another version', () => {
    const address = 'https://esm.sh/@statebloom/view@0.1.0?dev';
    expect(guard([], '0.1.0', address).status).toBe(0);
    const result = guard([], '0.1.1', address);
    expect(result.status, result.out).toBe(1);
    expect(result.out).toContain('README.md pins @statebloom/view@0.1.0');
  });

  it('reads a caret range as npm does', () => {
    const accepted = (range: string, versions: string[]) =>
      versions.filter((version) => caretAccepts(range, version));
    expect(accepted('^0.1.1', ['0.1.0', '0.1.1', '0.1.9', '0.2.0'])).toEqual(['0.1.1', '0.1.9']);
    expect(accepted('^1.2.0', ['1.1.9', '1.9.0', '2.0.0'])).toEqual(['1.9.0']);
  });

  it('holds what the scaffold copies and pins in this repository', () => {
    const root = resolve(HERE, '../..');
    const carried = starterPackages(readWorkspaceManifests(root), readTemplates(root));
    // view and its own dependencies are the bundle; the others are named by a template.
    for (const name of ['view', 'observe', 'core', 'ui', 'router', 'local-first', 'testing']) {
      expect(carried, name).toContain(`@statebloom/${name}`);
    }
    expect(carried).toContain('statebloom-lint-preset');
  });
});
