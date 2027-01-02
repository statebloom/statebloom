// The release guards in scripts/lib/publish.mjs: each rule over planted manifests (it
// must report the violation and pass without it), then the rules that must hold on this
// repository's own manifests. Lives here because this directory's config (`pnpm run test:guards`)
// is the one that runs tests under scripts/.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PUBLIC_REPO } from '../../site/scripts/lib/public-repo.mjs';
import {
  buildOrderFindings,
  closureFindings,
  declaresTypes,
  FIRST_RELEASE,
  generatedDocsFor,
  githubOwnerRepo,
  missingTarballFiles,
  packCheckInstallArgs,
  packCheckInstallHint,
  packedReleases,
  prepackFinding,
  prereleaseTagFindings,
  PUBLIC_PACKAGES,
  PUBLISH_REF,
  publishSourceFindings,
  readPackCheckInstall,
  readWorkspaceManifests,
  releaseArguments,
  releaseCheck,
  releaseCooldownMinutes,
  releaseCutoff,
  releaseFindings,
  REPOSITORY_URL,
  repositoryFinding,
  scaffoldDifferences,
  stampWebTypesVersion,
  versionFindings,
} from '../lib/publish.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

type Manifest = Parameters<typeof prepackFinding>[0];

/** A workspace of planted manifests, each in `packages/<unscoped name>`. */
function workspaceOf(...manifests: Manifest[]) {
  return new Map(
    manifests.map((manifest) => [
      manifest.name,
      { dir: `packages/${manifest.name.replace(/^@[^/]+\//, '')}`, manifest },
    ])
  );
}

describe('release findings', () => {
  const core = { name: '@x/core', private: false };
  const view = { name: '@x/view', dependencies: { '@x/core': 'workspace:*', zod: '^4.0.0' } };

  it('pass for a public closure with nothing private', () => {
    expect(releaseFindings(workspaceOf(core, view), ['@x/core', '@x/view'])).toEqual([]);
  });

  it('name each public package that is still private', () => {
    const findings = releaseFindings(
      workspaceOf({ ...core, private: true }, { ...view, private: true }),
      ['@x/core', '@x/view']
    );
    expect(findings).toHaveLength(2);
    expect(findings[0]).toContain('@x/core is "private": true in packages/core/package.json');
    expect(findings[1]).toContain('@x/view is "private": true in packages/view/package.json');
  });

  it('name a runtime dependency outside the public list, in every runtime field', () => {
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      const ui = { name: '@x/ui', [field]: { '@x/view': 'workspace:^0.1.0' } };
      const findings = closureFindings(workspaceOf(view, ui, core), ['@x/ui']);
      expect(findings).toEqual([expect.stringContaining(`@x/ui names @x/view in`)]);
      expect(findings[0]).toContain(`\`${field}\``);
    }
  });

  it('ignore devDependencies and non-workspace dependencies for the closure', () => {
    const ui = { name: '@x/ui', devDependencies: { '@x/view': 'workspace:*' } };
    expect(closureFindings(workspaceOf(core, view, ui), ['@x/core', '@x/ui'])).toEqual([]);
  });

  it('name a listed package the workspace does not declare', () => {
    expect(closureFindings(workspaceOf(core), ['@x/core', '@x/gone'])).toEqual([
      expect.stringContaining('@x/gone is listed as public'),
    ]);
  });

  it('name a non-private package missing from the public list', () => {
    expect(releaseFindings(workspaceOf(core, view), ['@x/core'])).toEqual([
      expect.stringContaining('@x/view (packages/view) is not "private": true'),
    ]);
    expect(releaseFindings(workspaceOf(core, { ...view, private: true }), ['@x/core'])).toEqual([]);
  });
});

describe('workspace manifests', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'statebloom-workspace-'));
  });
  afterEach(() => {
    rmSync(root, { force: true, recursive: true });
  });

  const plant = (yaml: string, manifests: Readonly<Record<string, Manifest>>): void => {
    writeFileSync(join(root, 'pnpm-workspace.yaml'), yaml);
    for (const [dir, manifest] of Object.entries(manifests)) {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, 'package.json'), JSON.stringify(manifest));
    }
  };

  it('hold every package pnpm-workspace.yaml lists, so a public one anywhere is a finding', () => {
    const yaml = readFileSync(resolve(REPO_ROOT, 'pnpm-workspace.yaml'), 'utf8');
    plant(yaml, {
      benchmarks: { name: 'x-benchmarks' },
      'docs-deploy': { name: 'x-docs-deploy' },
      'examples/demo': { name: 'x-demo', private: true },
      'packages/core': { name: '@x/core' },
    });
    expect(releaseFindings(readWorkspaceManifests(root), ['@x/core'])).toEqual([
      expect.stringContaining('x-benchmarks (benchmarks) is not "private": true'),
      expect.stringContaining('x-docs-deploy (docs-deploy) is not "private": true'),
    ]);
  });

  it.each(['packages/**', '!packages/old', '*'])('refuse the pattern %s', (pattern) => {
    plant(`packages:\n  - '${pattern}'\n`, {});
    expect(() => readWorkspaceManifests(root)).toThrow(JSON.stringify(pattern));
  });
});

describe('release check by mode', () => {
  const core = { name: '@x/core', private: true };
  const view = { name: '@x/view', private: true, dependencies: { '@x/core': 'workspace:*' } };
  const ui = { name: '@x/ui', dependencies: { '@x/view': 'workspace:*' } };
  const stray = { name: '@x/stray' };

  it('passes a dry run while public packages are private, naming each as a blocker', () => {
    const check = releaseCheck(workspaceOf(core, view), { dryRun: true }, ['@x/core', '@x/view']);
    expect(check.failures).toEqual([]);
    expect(check.blocksPublish).toEqual([
      expect.stringContaining('@x/core is "private": true'),
      expect.stringContaining('@x/view is "private": true'),
    ]);
  });

  it('fails a dry run on a closure gap or an unlisted public package', () => {
    const workspace = workspaceOf(core, view, ui, stray);
    const check = releaseCheck(workspace, { dryRun: true }, ['@x/core', '@x/ui']);
    expect(check.failures).toEqual([
      expect.stringContaining('@x/ui names @x/view in'),
      expect.stringContaining('@x/stray (packages/stray) is not "private": true'),
    ]);
    expect(check.blocksPublish).toEqual([expect.stringContaining('@x/core is "private": true')]);
  });

  it('fails a real publish on every release finding, private packages included', () => {
    const workspace = workspaceOf(core, view, ui, stray);
    const names = ['@x/core', '@x/ui'];
    const check = releaseCheck(workspace, { dryRun: false }, names);
    expect(check.failures).toEqual(releaseFindings(workspace, names));
    expect(check.failures).toHaveLength(3);
    expect(check.blocksPublish).toEqual([]);
  });
});

describe('release arguments', () => {
  it('passes every argument on to changeset publish in a real publish', () => {
    expect(releaseArguments([])).toEqual({ mode: 'publish', publishArgs: [] });
    expect(releaseArguments(['--otp', '123456'])).toEqual({
      mode: 'publish',
      publishArgs: ['--otp', '123456'],
    });
  });

  it('takes --dry-run alone', () => {
    expect(releaseArguments(['--dry-run'])).toEqual({ mode: 'dry-run' });
    expect(() => releaseArguments(['--dry-run', '--otp', '123456'])).toThrow(
      '`--dry-run` takes no other arguments; got --otp 123456.'
    );
    expect(() => releaseArguments(['--pack-only', 'out', '--dry-run'])).toThrow(
      '`--dry-run` takes no other arguments'
    );
  });

  it('takes --pack-only and --publish-packed with a directory and nothing else', () => {
    expect(releaseArguments(['--pack-only', 'release-pack'])).toEqual({
      mode: 'pack-only',
      dir: 'release-pack',
    });
    expect(releaseArguments(['--publish-packed', 'release-pack'])).toEqual({
      mode: 'publish-packed',
      dir: 'release-pack',
    });
    for (const args of [
      ['--publish-packed'],
      ['--publish-packed', '--otp'],
      ['--publish-packed', 'release-pack', '--otp', '123456'],
      ['release-pack', '--publish-packed'],
      ['--pack-only', 'release-pack', '--publish-packed', 'release-pack'],
    ]) {
      expect(() => releaseArguments(args), args.join(' ')).toThrow(
        'takes one other argument, a directory'
      );
    }
  });
});

describe('prereleases', () => {
  it('are made by a dry run or a pack, and never by a publish', () => {
    expect(releaseArguments(['--dry-run', '--prerelease', '0'])).toEqual({
      mode: 'dry-run',
      prerelease: '0',
    });
    expect(releaseArguments(['--prerelease', '12', '--pack-only', 'out'])).toEqual({
      mode: 'pack-only',
      dir: 'out',
      prerelease: '12',
    });
    for (const args of [[], ['--otp', '123456'], ['--publish-packed', 'out']]) {
      expect(() => releaseArguments([...args, '--prerelease', '0']), args.join(' ')).toThrow(
        'goes with `--dry-run` or `--pack-only <dir>` alone'
      );
    }
    for (const number of [[], [''], ['01'], ['next.0'], ['0.1.0'], ['--otp']]) {
      expect(() => releaseArguments(['--dry-run', '--prerelease', ...number])).toThrow(
        'takes the number of the prerelease'
      );
    }
  });

  it('may only have the npm tag next', () => {
    const release = (version: string, tag: string) => ({ name: '@x/core', version, tag });
    expect(
      prereleaseTagFindings([release('0.1.0-next.0', 'next'), release('0.1.0', 'latest')])
    ).toEqual([]);
    for (const tag of ['latest', 'beta']) {
      expect(prereleaseTagFindings([release('0.1.0-next.0', tag)])).toEqual([
        expect.stringContaining(`@x/core@0.1.0-next.0 is a prerelease with the npm tag \`${tag}\``),
      ]);
    }
  });

  it('start from the first release, and no other release starts from one', () => {
    const findings = (version: string, prerelease: boolean) =>
      versionFindings(workspaceOf({ name: '@x/core', version }), { prerelease }, ['@x/core']);
    expect(findings(FIRST_RELEASE, true)).toEqual([]);
    expect(findings(FIRST_RELEASE, false)).toEqual([]);
    expect(findings('0.2.0', false)).toEqual([]);
    expect(findings('0.2.0', true)).toEqual([expect.stringContaining('@x/core is at 0.2.0')]);
    expect(findings('0.1.0-next.0', false)).toEqual([
      expect.stringContaining('would be published as `latest`'),
    ]);
  });
});

describe('packed releases', () => {
  const release = (name: string, kind = 'publish') => ({
    kind,
    name,
    version: '0.2.0',
    access: 'public',
    tag: 'latest',
    tarball: { path: `packages/${name.replace('@', '').replace('/', '-')}-0.2.0.tgz` },
  });

  it('lists every publish entry of the plan in plan order, level by level', () => {
    const plan = {
      version: 1,
      plan: [[release('@x/core')], [release('@x/view'), release('@x/tag-only', 'tag-only')]],
    };
    expect(packedReleases(plan)).toEqual([
      {
        name: '@x/core',
        version: '0.2.0',
        access: 'public',
        tag: 'latest',
        tarball: 'packages/x-core-0.2.0.tgz',
      },
      {
        name: '@x/view',
        version: '0.2.0',
        access: 'public',
        tag: 'latest',
        tarball: 'packages/x-view-0.2.0.tgz',
      },
    ]);
    expect(packedReleases({ version: 1, plan: [] })).toEqual([]);
  });

  it('refuses a file that is not a version 1 plan', () => {
    for (const file of [null, {}, { version: 2, plan: [] }, { version: 1 }, [[release('@x/a')]]]) {
      expect(() => packedReleases(file), JSON.stringify(file)).toThrow(
        'not a version 1 publish plan'
      );
    }
  });
});

describe('publish repository', () => {
  it('derives owner/repo from a browsable GitHub repository URL', () => {
    expect(githubOwnerRepo('https://github.com/statebloom/statebloom')).toBe(
      'statebloom/statebloom'
    );
    expect(githubOwnerRepo('https://github.com/some-org/repo.js')).toBe('some-org/repo.js');
    for (const url of [
      'https://gitlab.com/statebloom/statebloom',
      'https://github.com/statebloom',
      'https://github.com/statebloom/statebloom/tree/main',
      'git+https://github.com/statebloom/statebloom.git',
      'https://github.com/statebloom/statebloom/',
    ]) {
      expect(() => githubOwnerRepo(url), url).toThrow('is not a https://github.com/<owner>/<repo>');
    }
  });

  const repo = 'https://github.com/statebloom/statebloom';

  const actions = {
    GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY: 'statebloom/statebloom',
    GITHUB_REF: 'refs/heads/main',
  };

  it('allows a real publish outside GitHub Actions or from main of the public repository', () => {
    expect(publishSourceFindings({}, repo)).toEqual([]);
    const fork = { GITHUB_REPOSITORY: 'someone/fork', GITHUB_REF: 'refs/heads/topic' };
    expect(publishSourceFindings(fork, repo)).toEqual([]);
    expect(publishSourceFindings(actions, repo)).toEqual([]);
  });

  it('refuses a real publish from another repository inside GitHub Actions, naming both', () => {
    for (const GITHUB_REPOSITORY of ['example-org/statebloom', 'StateBloom/statebloom']) {
      const findings = publishSourceFindings({ ...actions, GITHUB_REPOSITORY }, repo);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toContain(`runs in ${GITHUB_REPOSITORY}`);
      expect(findings[0]).toContain('only from statebloom/statebloom');
      expect(findings[0]).toContain('PUBLIC_REPO');
    }
    expect(publishSourceFindings({ ...actions, GITHUB_REPOSITORY: undefined }, repo)).toEqual([
      expect.stringContaining('runs in an unnamed repository'),
    ]);
  });

  it('refuses a real publish from any ref but main inside GitHub Actions, naming both', () => {
    for (const GITHUB_REF of [
      'refs/heads/topic',
      'refs/heads/main-fix',
      'refs/heads/Main',
      'refs/tags/v0.2.0',
      'refs/pull/7/merge',
      'main',
    ]) {
      const findings = publishSourceFindings({ ...actions, GITHUB_REF }, repo);
      expect(findings, GITHUB_REF).toHaveLength(1);
      expect(findings[0]).toContain(`runs on ${GITHUB_REF}`);
      expect(findings[0]).toContain(`only from ${PUBLISH_REF}`);
    }
    expect(publishSourceFindings({ ...actions, GITHUB_REF: undefined }, repo)).toEqual([
      expect.stringContaining('runs on an unnamed ref'),
    ]);
    const elsewhere = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'someone/fork' };
    expect(publishSourceFindings(elsewhere, repo)).toEqual([
      expect.stringContaining('runs in someone/fork'),
      expect.stringContaining('runs on an unnamed ref'),
    ]);
  });
});

describe('build order', () => {
  it('requires every build dependency, devDependencies included, earlier in the order', () => {
    const testing = { name: '@x/testing' };
    const view = { name: '@x/view', devDependencies: { '@x/testing': 'workspace:*' } };
    expect(buildOrderFindings(workspaceOf(testing, view), ['@x/testing', '@x/view'])).toEqual([]);
    expect(buildOrderFindings(workspaceOf(testing, view), ['@x/view', '@x/testing'])).toEqual([
      expect.stringContaining('builds against @x/testing (`devDependencies`), which comes after'),
    ]);
    expect(buildOrderFindings(workspaceOf(testing, view), ['@x/view'])).toEqual([
      expect.stringContaining('is not in the build order'),
    ]);
  });
});

describe('prepack', () => {
  const scripts = { build: 'tsc', 'clean-dist': 'rm -rf dist' };

  it('accepts clean-dist then build, by name or by command, with later steps', () => {
    for (const prepack of [
      'pnpm run clean-dist && pnpm run build',
      'rm -rf dist && tsc',
      'pnpm run clean-dist && pnpm run build && node stamp.mjs',
    ]) {
      expect(prepackFinding({ name: 'p', scripts: { ...scripts, prepack } })).toBeNull();
    }
  });

  it('rejects a missing prepack, a build without the clean, and the wrong order', () => {
    expect(prepackFinding({ name: 'p', scripts })).toContain('has no "prepack" script');
    for (const prepack of ['pnpm run build', 'pnpm run build && pnpm run clean-dist', 'tsc']) {
      expect(prepackFinding({ name: 'p', scripts: { ...scripts, prepack } })).toContain(
        'must start with'
      );
    }
    expect(prepackFinding({ name: 'p', scripts: { prepack: 'tsc' } })).toContain(
      'lacks a "clean-dist" or "build" script'
    );
  });
});

describe('repository', () => {
  it('requires the canonical URL and the package directory', () => {
    const repository = { type: 'git', url: REPOSITORY_URL, directory: 'packages/view' };
    expect(repositoryFinding({ name: 'v', repository }, 'packages/view')).toBeNull();
    expect(repositoryFinding({ name: 'v', repository }, 'packages/ui')).toContain('"directory"');
    const bare = { name: 'v', repository: REPOSITORY_URL };
    expect(repositoryFinding(bare, 'packages/view')).not.toBeNull();
    expect(repositoryFinding({ name: 'v' }, 'packages/view')).toContain('is null');
  });
});

describe('tarball checks', () => {
  it('attw applies only to a package that declares types', () => {
    expect(declaresTypes({ name: 'a', types: './dist/index.d.ts' })).toBe(true);
    expect(
      declaresTypes({ name: 'b', exports: { './x.js': { types: './x.d.ts', import: './x.js' } } })
    ).toBe(true);
    expect(declaresTypes({ name: 'c', exports: { '.': './index.js' } })).toBe(false);
    expect(declaresTypes({ name: 'cli' })).toBe(false);
  });

  it('names the required files a tarball lacks', () => {
    const entries = ['package/package.json', 'package/API.md', 'package/dist/index.js'];
    expect(missingTarballFiles(entries, ['API.md', 'help-exports.json'])).toEqual([
      'help-exports.json',
    ]);
  });

  it("takes each package's generated docs from the generated-artifact list", () => {
    expect(generatedDocsFor('packages/view').sort()).toEqual(['API.md', 'help-exports.json']);
    expect(generatedDocsFor('packages/core')).toEqual(['API.md']);
    expect(generatedDocsFor('packages/router')).toEqual([]);
  });

  it('compares a scaffold with its template, restoring .gitignore', () => {
    const template = ['_gitignore', 'package.json', 'src/app.ts', '.vscode/settings.json'];
    const scaffold = [
      '.gitignore',
      'package.json',
      'src/app.ts',
      '.vscode/settings.json',
      'CLAUDE.md',
    ];
    expect(scaffoldDifferences(template, scaffold)).toEqual({ missing: [], unexpected: [] });
    expect(
      scaffoldDifferences(template, ['_gitignore', 'package.json', 'src/app.ts', 'CLAUDE.md'])
    ).toEqual({
      missing: ['.gitignore', '.vscode/settings.json'],
      unexpected: ['_gitignore'],
    });
    expect(
      scaffoldDifferences(
        ['package.json', '.DS_Store', 'src/.DS_Store'],
        ['package.json', 'CLAUDE.md']
      )
    ).toEqual({ missing: [], unexpected: [] });
  });

  it('expects the Claude Code files a scaffold generates from the template', () => {
    const template = ['AGENTS.md', '.agents/skills/x/SKILL.md'];
    const generated = ['CLAUDE.md', '.claude/skills/x/SKILL.md'];
    expect(scaffoldDifferences(template, [...template, ...generated])).toEqual({
      missing: [],
      unexpected: [],
    });
    expect(scaffoldDifferences(template, template)).toEqual({
      missing: ['.claude/skills/x/SKILL.md', 'CLAUDE.md'],
      unexpected: [],
    });
  });
});

describe('web-types version stamp', () => {
  const doc = [
    '{',
    '  "name": "@x/view",',
    '  "version": "0.1.0",',
    '  "contributions": { "html": { "version": "keep" } }',
    '}',
    '',
  ].join('\n');

  it('rewrites only the top-level version line', () => {
    expect(stampWebTypesVersion(doc, '0.2.0')).toBe(doc.replace('"0.1.0"', '"0.2.0"'));
    expect(stampWebTypesVersion(doc, '0.1.0')).toBe(doc);
  });

  it('refuses a document without a top-level version', () => {
    expect(() => stampWebTypesVersion('{\n  "name": "x"\n}\n', '1.0.0')).toThrow(
      'no top-level "version"'
    );
  });

  it.each(['packages/view/web-types.json', 'packages/ui/web-types.json'])(
    'stamps %s after a version bump without reformatting it',
    (file) => {
      const text = readFileSync(resolve(REPO_ROOT, file), 'utf8');
      const stamped = stampWebTypesVersion(text, '9.8.7-next.0');
      expect(JSON.parse(stamped)).toEqual({ ...JSON.parse(text), version: '9.8.7-next.0' });
      const changed = stamped.split('\n').filter((line, index) => line !== text.split('\n')[index]);
      expect(changed).toEqual(['  "version": "9.8.7-next.0",']);
    }
  );
});

describe('this repository', () => {
  const workspace = readWorkspaceManifests(REPO_ROOT);

  it('lists every package under packages/ as public, once', () => {
    const packageDirs = [...workspace.values()]
      .filter((pkg) => pkg.dir.startsWith('packages/'))
      .map((pkg) => pkg.manifest.name)
      .sort();
    expect([...PUBLIC_PACKAGES].sort()).toEqual(packageDirs);
    expect(new Set(PUBLIC_PACKAGES).size).toBe(PUBLIC_PACKAGES.length);
  });

  it('publishes from the repository PUBLIC_REPO names', () => {
    expect(REPOSITORY_URL).toBe(`git+https://github.com/${githubOwnerRepo(PUBLIC_REPO)}.git`);
  });

  it('builds PUBLIC_PACKAGES in dependency order', () => {
    expect(buildOrderFindings(workspace)).toEqual([]);
  });

  it('names the canonical repository in every public manifest', () => {
    const findings = PUBLIC_PACKAGES.map((name) => {
      const pkg = workspace.get(name);
      return pkg ? repositoryFinding(pkg.manifest, pkg.dir) : `${name} is missing`;
    }).filter((finding) => finding !== null);
    expect(findings).toEqual([]);
  });

  it('stamps web-types.json in the prepack of every package that ships one', () => {
    const shipping = [...workspace.values()].filter((pkg) => pkg.manifest['web-types']);
    expect(shipping.map((pkg) => pkg.manifest.name).sort()).toEqual([
      '@statebloom/ui',
      '@statebloom/view',
    ]);
    for (const pkg of shipping) {
      expect(pkg.manifest.scripts?.prepack).toMatch(
        /&& node \.\.\/\.\.\/scripts\/package-lifecycle\.mjs stamp-web-types$/
      );
    }
  });

  it('checks the generated docs before publishing every package that bundles some', () => {
    for (const name of PUBLIC_PACKAGES) {
      const pkg = workspace.get(name);
      if (pkg === undefined || generatedDocsFor(pkg.dir).length === 0) continue;
      expect([name, pkg.manifest.scripts?.prepublishOnly]).toEqual([
        name,
        'node ../../scripts/package-lifecycle.mjs require-docs',
      ]);
    }
  });
});

/** A `pnpm-workspace.yaml` with the cooldown keys the way the repository writes them. */
const WORKSPACE_YAML = [
  'packages:',
  "  - 'packages/*'",
  '',
  'overrides:',
  '  vite: ^8.3.7',
  '',
  '# Release-age cooldown.',
  'minimumReleaseAge: 10080',
  'minimumReleaseAgeStrict: true',
  'minimumReleaseAgeExclude: []',
  '',
].join('\n');

const NOW = new Date('2026-03-10T12:00:00.000Z');

describe('check:pack installs', () => {
  it('run no dependency lifecycle scripts', () => {
    const args = packCheckInstallArgs(WORKSPACE_YAML, NOW);
    expect(args[0]).toBe('install');
    expect(args).toContain('--ignore-scripts');
  });

  it('read the cooldown from the workspace file, not a copy', () => {
    expect(releaseCooldownMinutes(WORKSPACE_YAML)).toBe(10_080);
    expect(releaseCooldownMinutes(WORKSPACE_YAML.replace('10080', '90 # an hour and a half'))).toBe(
      90
    );
    const workspace = readFileSync(resolve(REPO_ROOT, 'pnpm-workspace.yaml'), 'utf8');
    expect(releaseCooldownMinutes(workspace)).toBeGreaterThan(0);
    expect(readPackCheckInstall(REPO_ROOT, NOW).args).toContain(
      `--before=${releaseCutoff(workspace, NOW)}`
    );
  });

  it('refuse versions published after exactly the configured number of minutes before now', () => {
    expect(releaseCutoff(WORKSPACE_YAML, NOW)).toBe('2026-03-03T12:00:00.000Z');
    expect(packCheckInstallArgs(WORKSPACE_YAML, NOW)).toContain(
      '--before=2026-03-03T12:00:00.000Z'
    );
    const ninety = WORKSPACE_YAML.replace('10080', '90');
    expect(releaseCutoff(ninety, NOW)).toBe('2026-03-10T10:30:00.000Z');
    // The clock is the only other input: a later now moves the cutoff by the same amount.
    expect(releaseCutoff(ninety, new Date(NOW.getTime() + 60_000))).toBe(
      '2026-03-10T10:31:00.000Z'
    );
  });

  it('fail on a missing or malformed cooldown instead of defaulting', () => {
    const without = WORKSPACE_YAML.replace('minimumReleaseAge: 10080\n', '');
    const malformed = [
      'minimumReleaseAge: 7d',
      'minimumReleaseAge: "10080"',
      'minimumReleaseAge: 0',
      'minimumReleaseAge: -5',
      'minimumReleaseAge: 1.5',
      'minimumReleaseAge:',
      'minimumReleaseAge: 10080 10080',
    ];
    expect(() => releaseCooldownMinutes(without)).toThrow(/minimumReleaseAge/);
    expect(() => packCheckInstallArgs(without, NOW)).toThrow(/minimumReleaseAge/);
    // Commented out and nested keys are not the workspace's setting.
    expect(() => releaseCooldownMinutes('# minimumReleaseAge: 10080\n')).toThrow(
      /minimumReleaseAge/
    );
    expect(() => releaseCooldownMinutes('other:\n  minimumReleaseAge: 10080\n')).toThrow(
      /minimumReleaseAge/
    );
    for (const line of malformed) {
      const yaml = WORKSPACE_YAML.replace('minimumReleaseAge: 10080', line);
      expect(() => releaseCooldownMinutes(yaml), line).toThrow(/minimumReleaseAge/);
      expect(() => packCheckInstallArgs(yaml, NOW), line).toThrow(/minimumReleaseAge/);
    }
    expect(() => packCheckInstallArgs(WORKSPACE_YAML, new Date('nope'))).toThrow(/clock/);
  });

  it('hold a package the workspace exempts to the cooldown too', () => {
    const yaml = WORKSPACE_YAML.replace(
      'minimumReleaseAgeExclude: []',
      'minimumReleaseAgeExclude:\n  - vite@8.3.9'
    );
    expect(packCheckInstallArgs(yaml, NOW)).toEqual(packCheckInstallArgs(WORKSPACE_YAML, NOW));
    expect(packCheckInstallHint(yaml, NOW)).toMatch(/minimumReleaseAgeExclude.*does not apply/);
  });

  it('tell a maintainer what to do when no version is old enough', () => {
    const hint = packCheckInstallHint(WORKSPACE_YAML, NOW);
    expect(hint).toContain('2026-03-03T12:00:00.000Z');
    expect(hint).toContain('10080');
    expect(hint).toMatch(/wait/i);
  });
});
