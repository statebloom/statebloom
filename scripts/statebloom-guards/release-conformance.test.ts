// `pnpm release` and the two gates it reads files for: a real publish refuses while a conformance entry
// is stale or missing, or a changeset is pending, and a dry run or a prerelease reports either and goes on.
// The release script runs as a process in a small repository, with a `pnpm` and an `npm` that build and
// publish nothing.
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { readEvidence } from '../conformance/evidence.mjs';
import { buildReport, REPORT_SOURCE, reportSource } from '../conformance/report.mjs';
import { PUBLIC_PACKAGES, readWorkspaceManifests } from '../lib/publish.mjs';
import {
  record,
  removeRepositories,
  repository,
  validEntries,
  write,
} from './conformance-fixture.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

afterAll(removeRepositories);

/** What a release reads of the repository, beside the records. */
function prepare(root: string): void {
  for (const dir of [
    'conformance',
    'lib',
    'screen-reader',
    'statebloom-guards/starter-release.mjs',
    'release.mjs',
  ]) {
    cpSync(join(REPO_ROOT, 'scripts', dir), join(root, 'scripts', dir), { recursive: true });
  }
  cpSync(join(REPO_ROOT, 'site/scripts/lib'), join(root, 'site/scripts/lib'), { recursive: true });
  cpSync(join(REPO_ROOT, 'pnpm-workspace.yaml'), join(root, 'pnpm-workspace.yaml'));
  for (const { dir } of readWorkspaceManifests(REPO_ROOT).values()) {
    cpSync(join(REPO_ROOT, dir, 'package.json'), join(root, dir, 'package.json'));
  }
  // The release also reads the starter's templates and the pending changesets (the test's, if any).
  for (const dir of ['template', 'template-app']) {
    const path = join('packages/create-statebloom', dir);
    cpSync(join(REPO_ROOT, path), join(root, path), {
      recursive: true,
      filter: (source) => !source.endsWith('node_modules'),
    });
  }
  // What a prerelease writes its version into, beside the manifests.
  for (const path of [
    'packages/view/src/duplicate-runtime-check.ts',
    'packages/view/web-types.json',
    'packages/ui/web-types.json',
    'packages/view/README.md',
    'packages/ui/README.md',
    'packages/core/README.md',
  ]) {
    cpSync(join(REPO_ROOT, path), join(root, path));
  }
  write(root, '.changeset/README.md', '');
  command(root, 'pnpm', 'exit 0');
  command(root, 'npm', 'echo "npm $*"');
}

/** A command of that name for the release, in place of the real one. */
function command(root: string, name: string, script: string): void {
  write(root, `bin/${name}`, `#!/bin/sh\n${script}\n`);
  chmodSync(join(root, 'bin', name), 0o755);
}

/** Runs a release of `root` with the report that its records give, if they give one. */
function release(root: string, ...args: string[]) {
  prepare(root);
  const { report } = buildReport(root, readEvidence(root), 'a11y@example.com');
  if (report !== undefined) write(root, REPORT_SOURCE, reportSource(report));
  return runRelease(root, ...args);
}

function runRelease(root: string, ...args: string[]) {
  const { GITHUB_ACTIONS: _ci, ...env } = process.env;
  const { status, stderr, stdout } = spawnSync(
    process.execPath,
    [join(root, 'scripts/release.mjs'), ...args],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...env, PATH: `${join(root, 'bin')}${delimiter}${env.PATH}` },
    }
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
      expect(result.out).not.toContain('check:pack');
    }
  );

  it('refuses while a section has no record', () => {
    expect(release(repository())).toMatchObject({
      out: expect.stringContaining('has no conformance record'),
      status: 1,
    });
  });

  it('refuses with current evidence and no report of it', () => {
    const root = withRecord(false);
    prepare(root);
    const { out, status } = runRelease(root, '--publish-packed', 'out');
    expect(status).toBe(1);
    expect(out).toContain('FAILED at step "conformance-report"');
    expect(out).toContain(`there is no ${REPORT_SOURCE}`);
  });

  it('goes on with current evidence', () => {
    const { out } = release(withRecord(false), '--publish-packed', 'out');
    expect(out).not.toContain('"conformance');
    expect(out).toContain('FAILED at step "publish-plan"');
  });

  it('reports stale evidence in a dry run without failing', () => {
    const { out, status } = release(withRecord(true), '--dry-run');
    expect(status, out).toBe(0);
    expect(out).toContain(`dry run passed for ${PUBLIC_PACKAGES.length} packages`);
    expect(out).toContain(FINDING);
  });
});

function withChangeset(stale = false): string {
  const root = withRecord(stale);
  write(
    root,
    '.changeset/tone.md',
    "---\n'@statebloom/ui': minor\ncreate-statebloom: patch\n---\n\nA tone.\n"
  );
  return root;
}

describe('the changesets step of a release', () => {
  it.each([[[]], [['--pack-only', 'out']], [['--publish-packed', 'out']]])(
    'refuses %j while a changeset is pending, before anything is built',
    (args) => {
      const { out, status } = release(withChangeset(), ...args);
      expect(status).toBe(1);
      expect(out).toContain('FAILED at step "changesets"');
      expect(out).toContain('1 changeset is pending in .changeset/ (tone.md)');
      expect(out).not.toContain('check:pack');
    }
  );

  it('reports it in a dry run without failing', () => {
    const { out, status } = release(withChangeset(), '--dry-run');
    expect(status, out).toBe(0);
    expect(out).toContain('1 changeset is pending');
  });
});

describe('a prerelease', () => {
  const VERSION = '0.1.0-next.3';

  /** The files that name the version, as `check:pack` finds them in `root`. */
  const STAGED = [
    'packages/core/README.md',
    'packages/create-statebloom/template-app/package.json',
    'packages/create-statebloom/template/README.md',
    'packages/create-statebloom/template/package.json',
    'packages/ui/README.md',
    'packages/ui/package.json',
    'packages/view/package.json',
    'packages/view/src/duplicate-runtime-check.ts',
    'packages/view/web-types.json',
  ];

  /** Writes a publish plan, as `changeset pack` does, with every package at `version`. */
  function plan(root: string, version: string, tag: string): void {
    const entry = (name: string) => ({
      access: 'public',
      kind: 'publish',
      name,
      tag,
      tarball: { path: `packages/${name.replace('@', '').replace('/', '-')}-${version}.tgz` },
      version,
    });
    write(
      root,
      'out/publish-plan.json',
      JSON.stringify({ version: 1, plan: [[entry('@statebloom/core')], [entry('@statebloom/ui')]] })
    );
  }

  /** Runs a dry run of the prerelease and returns the staged files as the pack check found them. */
  function pack(root: string) {
    prepare(root);
    const before = STAGED.map((path) => readFileSync(join(root, path), 'utf8'));
    command(
      root,
      'pnpm',
      `if [ "$2" = check:pack ]; then
  for file in ${STAGED.join(' ')}; do
    mkdir -p "seen/$(dirname "$file")" && cp "$file" "seen/$file"
  done
fi
echo "pnpm $*"`
    );
    const result = runRelease(root, '--dry-run', '--prerelease', '3');
    const seen = (path: string): string => readFileSync(join(root, 'seen', path), 'utf8');
    const after = STAGED.map((path) => readFileSync(join(root, path), 'utf8'));
    return { ...result, after, before, seen };
  }

  it('lists stale evidence and pending changesets, and goes on', () => {
    const { out, status } = pack(withChangeset(true));
    expect(status, out).toBe(0);
    expect(out).toContain('a prerelease goes on with these, and each blocks 0.1.0');
    expect(out).toContain(FINDING);
    expect(out).toContain('1 changeset is pending');
    expect(out).toContain('pnpm publish --dry-run --no-git-checks --tag next');
  });

  it('is packed at its version, with every StateBloom range exact', () => {
    const { seen } = pack(withChangeset());
    const manifest = (path: string) =>
      JSON.parse(seen(path)) as { version: string } & Record<string, Record<string, string>>;
    const ui = manifest('packages/ui/package.json');
    expect(ui.version).toBe(VERSION);
    expect(ui.peerDependencies['@statebloom/view']).toBe(`workspace:${VERSION}`);
    for (const template of ['template', 'template-app']) {
      const { dependencies, devDependencies } = manifest(
        `packages/create-statebloom/${template}/package.json`
      );
      const ranges = Object.entries({ ...dependencies, ...devDependencies }).filter(([name]) =>
        name.startsWith('@statebloom/')
      );
      expect(ranges.length).toBeGreaterThan(0);
      for (const [name, range] of ranges) expect(range, name).toBe(VERSION);
    }
    expect(seen('packages/create-statebloom/template/README.md')).toContain(
      `@statebloom/view@${VERSION}?dev`
    );
    expect(seen('packages/ui/README.md')).toContain(`@statebloom/ui@${VERSION}/styles.css`);
    expect(seen('packages/view/src/duplicate-runtime-check.ts')).toContain(
      `RUNTIME_VERSION = '${VERSION}'`
    );
    expect(JSON.parse(seen('packages/view/web-types.json')).version).toBe(VERSION);
  });

  it('leaves the checkout and the changesets as they were', () => {
    const root = withChangeset();
    const { after, before } = pack(root);
    expect(after).toEqual(before);
    expect(existsSync(join(root, '.changeset/tone.md'))).toBe(true);
  });

  it('says in the READMEs what it promises, and that the evidence is incomplete', () => {
    const stale = pack(withRecord(true));
    for (const name of ['ui', 'core']) {
      expect(stale.seen(`packages/${name}/README.md`)).toMatch(
        new RegExp(`^# @statebloom/${name}\n\n> \\*\\*Prerelease \`0\\.1\\.0-next\\.3\`\\.\\*\\*`)
      );
    }
    const incomplete = 'The evidence on accessibility is incomplete. For 1 of the 1 components';
    expect(stale.seen('packages/ui/README.md')).toContain(incomplete);
    expect(stale.seen('packages/core/README.md')).not.toContain('accessibility');
    expect(pack(withRecord(false)).seen('packages/ui/README.md')).not.toContain(incomplete);
  });

  it('is packed with the npm tag next', () => {
    const root = withRecord(true);
    prepare(root);
    for (const { dir } of readWorkspaceManifests(root).values()) {
      const path = join(root, dir, 'package.json');
      if (!dir.startsWith('packages/')) continue;
      const { private: _private, ...manifest } = JSON.parse(readFileSync(path, 'utf8'));
      writeFileSync(path, JSON.stringify(manifest));
    }
    plan(root, VERSION, 'latest');
    const { out, status } = runRelease(root, '--pack-only', 'out', '--prerelease', '3');
    expect(status, out).toBe(0);
    const { plan: packed } = JSON.parse(readFileSync(join(root, 'out/publish-plan.json'), 'utf8'));
    expect(packed.flat().map(({ tag }: { tag: string }) => tag)).toEqual(['next', 'next']);
  });

  it('is published as next while evidence is stale', () => {
    const root = withChangeset(true);
    plan(root, VERSION, 'next');
    const { out, status } = release(root, '--publish-packed', 'out');
    expect(status, out).toBe(0);
    expect(out).toContain(FINDING);
    expect(
      out.match(/^npm publish .* --access public --tag next --ignore-scripts$/gm)
    ).toHaveLength(2);
  });

  it('is refused as latest, before anything is published', () => {
    const root = withRecord(false);
    plan(root, VERSION, 'latest');
    const { out, status } = release(root, '--publish-packed', 'out');
    expect(status).toBe(1);
    expect(out).toContain('FAILED at step "npm-tag"');
    expect(out).toContain(
      `@statebloom/core@${VERSION} is a prerelease with the npm tag \`latest\``
    );
    expect(out).not.toContain('npm publish');
  });

  it('opens no way around the gate for 0.1.0', () => {
    const root = withRecord(true);
    plan(root, '0.1.0', 'next');
    const { out, status } = release(root, '--publish-packed', 'out');
    expect(status).toBe(1);
    expect(out).toContain('FAILED at step "conformance"');
    expect(out).not.toContain('npm publish');
  });

  it('is refused when the manifests hold its version, which would be published as latest', () => {
    const root = withRecord(false);
    prepare(root);
    const path = join(root, 'packages/core/package.json');
    writeFileSync(path, readFileSync(path, 'utf8').replace('"0.1.0"', `"${VERSION}"`));
    const { out, status } = runRelease(root);
    expect(status).toBe(1);
    expect(out).toContain('FAILED at step "version"');
    expect(out).not.toContain('check:pack');
  });
});
