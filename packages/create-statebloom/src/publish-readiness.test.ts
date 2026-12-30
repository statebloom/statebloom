// create-statebloom publish readiness — a pack builds the CLI, the package declares its
// Node range, the scaffold gets a `.gitignore` (shipped as `_gitignore`, since npm drops a published
// `.gitignore`), and the printed next steps use the package manager that ran the CLI. Also the
// workspace-wide publish rules: every public package builds on `prepack`, and every public
// package's internal dependencies are public too, every manifest names the canonical repository,
// and nothing that ships links another GitHub repository or another docs origin.
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  closureFindings,
  prepackFinding,
  PUBLIC_PACKAGES,
  readWorkspaceManifests,
} from '../../../scripts/lib/statebloom-publish.mjs';
import { PUBLIC_REPO } from '../../../site/scripts/lib/public-repo.mjs';
import { SITE_URL } from '../../../site/scripts/lib/site-url.mjs';
import { detectPackageManager, nextSteps, run } from './create-statebloom.mjs';

const packageJson = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { engines?: { node?: string }; scripts?: Record<string, string> };

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** `owner/repo` of the canonical repository, the only StateBloom repository a shipped file links. */
const CANONICAL_REPOSITORY = new URL(PUBLIC_REPO).pathname.slice(1);

/**
 * Upstream projects a shipped file may link, each with the reason it is linked. Every other
 * `github.com/<owner>/<repo>` link must be `CANONICAL_REPOSITORY`: a repository the project does
 * not control can serve anything to the readers and coding agents that follow the link.
 */
const THIRD_PARTY_REPOSITORIES: Record<string, string> = {
  'changesets/changesets': 'Changesets writes every CHANGELOG.md, and each header credits it.',
  'preactjs/signals': 'The comparison page sets StateBloom signals against Preact Signals.',
  'webcomponents-cg/community-protocols':
    'The context protocol `@statebloom/view` implements (view README, src/context.ts, site pages).',
  'webcomponents/custom-elements-manifest':
    'The schema of the shipped custom-elements.json, cited by the editor-support page.',
  'dcastil/tailwind-merge': 'The overrides page compares class merging against tailwind-merge.',
  'catppuccin/palette':
    "The source of the palette behind `@statebloom/ui`'s optional Catppuccin themes; the attribution in NOTICE and the stylesheet header names it.",
  'ast-grep/ast-grep':
    "Each @statebloom/lint-preset rule's `$schema` line names ast-grep's own rule schema.",
};

/**
 * Default domains of static hosts. A shipped link to one of these, or to any host naming
 * StateBloom, is a docs origin and must be `SITE_URL`'s: someone else can claim the name.
 */
const HOSTED_DOMAIN =
  /\b(?:[a-z0-9-]+\.)+(?:pages\.dev|workers\.dev|netlify\.app|vercel\.app|github\.io)\b/gi;
/** Upstream projects' sites on such a host, each with the reason a shipped file links it. */
const THIRD_PARTY_HOSTS: Record<string, string> = {
  'ast-grep.github.io':
    'ast-grep runs the lint preset rules; the scaffold README and diagnostics page link its docs.',
  'microsoft.github.io': 'The Language Server Protocol, which the template check speaks.',
};
const STATEBLOOM_HOST = /https?:\/\/([a-z0-9.-]*statebloom[a-z0-9.-]*)/gi;
const GITHUB_LINK = /(?:github\.com|raw\.githubusercontent\.com)[/:]([\w.-]+)(?:\/([\w.-]+))?/gi;

/** A `files` or tsconfig glob as a regular expression over `/`-separated paths, matching what is below it too. */
function globRegExp(glob: string): RegExp {
  const pattern = glob.replace(/^\.\//, '').replace(/\/$/, '');
  let source = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === '*' && pattern[index + 1] === '*') {
      const slash = pattern[index + 2] === '/';
      source += slash ? '(?:.*/)?' : '.*';
      index += slash ? 2 : 1;
    } else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else source += char.replaceAll(/[.+^${}()|[\]\\]/g, String.raw`\$&`);
  }
  return new RegExp(`^${source}(?:/.*)?$`);
}

/** Every file below `root/dir`, relative to `root` with `/` separators; `node_modules` is skipped. */
function filesUnder(root: string, dir: string, skip: readonly string[] = []): string[] {
  const base = join(root, dir);
  if (!existsSync(base)) return [];
  if (statSync(base).isFile()) return [relative(root, base).split(sep).join('/')];
  return (readdirSync(base, { recursive: true }) as string[])
    .map((entry) => relative(root, join(base, entry)).split(sep).join('/'))
    .filter(
      (file) =>
        !file.split('/').includes('node_modules') &&
        !skip.some((dir) => file === dir || file.startsWith(`${dir}/`)) &&
        statSync(join(root, file)).isFile()
    );
}

type TsConfig = {
  compilerOptions?: { outDir?: string; rootDir?: string };
  exclude?: string[];
  include?: string[];
};

/**
 * The files whose text a pack of `packageDir` ships, relative to it. A `files` entry naming the
 * tsc `outDir` stands for the sources tsc compiles there (build output keeps their comments and
 * strings, and is gitignored, so a fresh checkout has none); every other entry ships as it is. A
 * negated entry drops what it matches, judged by the path the file has in the tarball.
 */
function shippedSources(packageDir: string): string[] {
  const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as {
    files?: string[];
  };
  const tsconfigPath = join(packageDir, 'tsconfig.json');
  const tsconfig: TsConfig = existsSync(tsconfigPath)
    ? JSON.parse(readFileSync(tsconfigPath, 'utf8'))
    : {};
  const strip = (path: string) => path.replace(/^\.\//, '').replace(/\/$/, '');
  const outDir = strip(tsconfig.compilerOptions?.outDir ?? '');
  const rootDir = strip(tsconfig.compilerOptions?.rootDir ?? '.');
  const include = (tsconfig.include ?? []).map(globRegExp);
  const exclude = (tsconfig.exclude ?? []).map(globRegExp);
  const entries = manifest.files ?? [];
  const negated = entries
    .filter((entry) => entry.startsWith('!'))
    .map((e) => globRegExp(e.slice(1)));
  const shipped = new Set<string>();
  const ship = (file: string, tarballPath: string) => {
    if (!negated.some((pattern) => pattern.test(tarballPath))) shipped.add(file);
  };
  for (const entry of entries.filter((e) => !e.startsWith('!')).map(strip)) {
    if (entry === outDir) {
      for (const file of filesUnder(packageDir, '.', [outDir])) {
        if (!include.some((p) => p.test(file)) || exclude.some((p) => p.test(file))) continue;
        ship(file, `${outDir}/${rootDir === '.' ? file : file.slice(rootDir.length + 1)}`);
      }
      continue;
    }
    const matcher = globRegExp(entry);
    for (const file of filesUnder(packageDir, '.', outDir ? [outDir] : [])) {
      if (matcher.test(file)) ship(file, file);
    }
  }
  return [...shipped].sort();
}

/**
 * Each line in `files` (relative to `root`) that links a GitHub repository other than the canonical
 * one or an allow-listed upstream project, or names a docs origin other than `SITE_URL`'s.
 */
function foreignLinkFindings(root: string, files: readonly string[]): string[] {
  const docsHost = new URL(SITE_URL).host;
  const findings: string[] = [];
  for (const file of files) {
    const bytes = readFileSync(join(root, file));
    if (bytes.includes(0)) continue;
    for (const [index, line] of bytes.toString('utf8').split('\n').entries()) {
      const where = `${file}:${index + 1}`;
      for (const [, owner, repo = ''] of line.matchAll(GITHUB_LINK)) {
        const name = `${owner}/${repo.replace(/\.+$/, '').replace(/\.git$/, '')}`.replace(
          /\/$/,
          ''
        );
        if (name !== CANONICAL_REPOSITORY && !Object.hasOwn(THIRD_PARTY_REPOSITORIES, name)) {
          findings.push(`${where} links github.com/${name}`);
        }
      }
      const hosts = [
        ...[...line.matchAll(HOSTED_DOMAIN)].map((match) => match[0]),
        ...[...line.matchAll(STATEBLOOM_HOST)].map((match) => match[1].replace(/\.+$/, '')),
      ];
      for (const host of new Set(hosts.map((h) => h.toLowerCase()))) {
        if (host === docsHost || Object.hasOwn(THIRD_PARTY_HOSTS, host)) continue;
        findings.push(`${where} names docs origin ${host}`);
      }
    }
  }
  return findings;
}

describe('create-statebloom publish readiness', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'create-statebloom-'));
  afterAll(() => rmSync(scratch, { force: true, recursive: true }));

  it('declares engines', () => {
    expect(packageJson.engines?.node).toBeTruthy();
  });

  // `PUBLIC_PACKAGES` is the intended-public list `pnpm release` and `pnpm pack:check` share. The
  // packages are still `"private": true` before the first release; `pnpm release` refuses to
  // publish until none is, so these two tests hold the rules that are true today.
  const workspace = readWorkspaceManifests(REPO_ROOT);
  const packageDirs = [...workspace.values()]
    .map((pkg) => pkg.dir)
    .filter((dir) => dir.startsWith('packages/'))
    .sort();

  it('every publishable package builds on prepack', () => {
    const findings = PUBLIC_PACKAGES.flatMap((name) => {
      const pkg = workspace.get(name);
      if (pkg === undefined) return [`${name} is not a workspace package`];
      const finding = prepackFinding(pkg.manifest);
      return finding === null ? [] : [finding];
    });
    expect(findings).toEqual([]);
  });

  it('every workspace dependency of a publishable package is publishable', () => {
    expect(closureFindings(workspace)).toEqual([]);
  });

  it('every package.json declares repository.url', () => {
    expect(packageDirs).toContain('packages/create-statebloom');
    for (const dir of packageDirs) {
      const manifest = JSON.parse(readFileSync(join(REPO_ROOT, dir, 'package.json'), 'utf8')) as {
        name: string;
        repository?: unknown;
      };
      expect([manifest.name, manifest.repository]).toEqual([
        manifest.name,
        { type: 'git', url: `git+${PUBLIC_REPO}.git`, directory: dir },
      ]);
    }
  });

  // What a coding agent or reader follows from a shipped file: the files each package's `files`
  // ships, the scaffold template, and the docs site's sources and public files.
  const shipped = [
    ...packageDirs.flatMap((dir) =>
      shippedSources(join(REPO_ROOT, dir)).map((file) => `${dir}/${file}`)
    ),
    ...filesUnder(REPO_ROOT, 'packages/create-statebloom/template'),
    ...filesUnder(REPO_ROOT, 'packages/create-statebloom/template-app'),
    ...filesUnder(REPO_ROOT, 'site/public'),
    ...filesUnder(REPO_ROOT, 'site/src'),
  ];

  it('no shipped file links a GitHub repository other than repository.url', () => {
    expect(shipped).toContain('packages/view/skills/statebloom/SKILL.md');
    expect(shipped).toContain(
      'packages/create-statebloom/template/.agents/skills/statebloom/SKILL.md'
    );
    expect(shipped).toContain('packages/view/src/context.ts');
    expect(shipped).not.toContain('packages/observe/src/cpu.test.ts');
    expect(shipped).toContain('site/src/layouts/DocsLayout.astro');
    expect(foreignLinkFindings(REPO_ROOT, [...new Set(shipped)])).toEqual([]);
  });

  it('the shipped agent instructions name the docs origin SITE_URL', () => {
    for (const file of [
      'packages/view/skills/statebloom/SKILL.md',
      'packages/view/AGENT_GUIDE.md',
      'packages/create-statebloom/template/AGENTS.md',
    ]) {
      expect([file, readFileSync(join(REPO_ROOT, file), 'utf8').includes(`${SITE_URL}/`)]).toEqual([
        file,
        true,
      ]);
    }
    // The scaffold writes the skill `@statebloom/view` ships; the two copies are one document.
    expect(
      readFileSync(
        join(REPO_ROOT, 'packages/create-statebloom/template/.agents/skills/statebloom/SKILL.md'),
        'utf8'
      )
    ).toBe(readFileSync(join(REPO_ROOT, 'packages/view/skills/statebloom/SKILL.md'), 'utf8'));
  });

  it('the shipped-link scan reports a foreign repository or docs origin in a shipped file', () => {
    const fixture = join(scratch, 'fixture-package');
    mkdirSync(join(fixture, 'src'), { recursive: true });
    writeFileSync(
      join(fixture, 'package.json'),
      JSON.stringify({ files: ['dist', 'README.md', '!dist/**/*.test.*'] })
    );
    writeFileSync(
      join(fixture, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { outDir: './dist', rootDir: './src' },
        include: ['src/**/*'],
      })
    );
    writeFileSync(
      join(fixture, 'src/index.ts'),
      [
        `// ${PUBLIC_REPO}/blob/main/README.md`,
        '// https://github.com/webcomponents-cg/community-protocols',
        '// https://github.com/example-org/statebloom/tree/main/packages/view',
      ].join('\n')
    );
    // Not shipped: the negated `files` entry drops compiled tests.
    writeFileSync(join(fixture, 'src/index.test.ts'), '// https://github.com/unlisted-owner/x\n');
    writeFileSync(
      join(fixture, 'README.md'),
      [
        `Docs: ${SITE_URL}/getting-started/`,
        'Clone git@github.com:unlisted-owner/statebloom.git or read https://statebloom.pages.dev/.',
      ].join('\n')
    );
    const files = shippedSources(fixture);
    expect(files).toEqual(['README.md', 'src/index.ts']);
    expect(foreignLinkFindings(fixture, files)).toEqual([
      'README.md:2 links github.com/unlisted-owner/statebloom',
      'README.md:2 names docs origin statebloom.pages.dev',
      'src/index.ts:3 links github.com/example-org/statebloom',
    ]);
  });

  it('no publishable unscoped package inherits restricted access', () => {
    const packagesDir = new URL('../../', import.meta.url);
    const config = JSON.parse(
      readFileSync(new URL('../../../.changeset/config.json', import.meta.url), 'utf8')
    ) as { access?: string };
    const unscoped = readdirSync(packagesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map(
        (entry) =>
          JSON.parse(readFileSync(new URL(`${entry.name}/package.json`, packagesDir), 'utf8')) as {
            name: string;
            publishConfig?: { access?: string };
          }
      )
      .filter((manifest) => !manifest.name.startsWith('@'));
    expect(unscoped.map((manifest) => manifest.name)).toContain('create-statebloom');
    for (const manifest of unscoped) {
      expect([manifest.name, manifest.publishConfig?.access ?? config.access]).toEqual([
        manifest.name,
        'public',
      ]);
    }
  });

  it('scaffolds a.gitignore from the template _gitignore', async () => {
    const target = join(scratch, 'app');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(await run([target])).toBe(0);
    } finally {
      vi.restoreAllMocks();
    }
    expect(readFileSync(join(target, '.gitignore'), 'utf8')).toContain('node_modules/');
    expect(existsSync(join(target, '_gitignore'))).toBe(false);
  });

  it('sets up Claude Code: the skill where it looks for one, and a CLAUDE.md importing AGENTS.md', async () => {
    const target = join(scratch, 'claude-app');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(await run([target])).toBe(0);
    } finally {
      vi.restoreAllMocks();
    }
    const skills = (root: string) =>
      filesUnder(target, root).map((file) => [
        relative(root, file),
        readFileSync(join(target, file), 'utf8'),
      ]);
    expect(skills('.claude/skills')).toEqual(skills('.agents/skills'));
    expect(skills('.claude/skills').map(([file]) => file)).toContain('statebloom/SKILL.md');
    expect(readFileSync(join(target, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n');
    expect(readFileSync(join(target, 'AGENTS.md'), 'utf8')).toBe(
      readFileSync(join(REPO_ROOT, 'packages/create-statebloom/template/AGENTS.md'), 'utf8')
    );
    // Generated, so the template holds one copy of the skill.
    expect(existsSync(join(REPO_ROOT, 'packages/create-statebloom/template/.claude'))).toBe(false);
  });

  it('configures the MCP server at the bin of a package the project installs', () => {
    const read = (path: string) => JSON.parse(readFileSync(join(REPO_ROOT, path), 'utf8'));
    const template = 'packages/create-statebloom/template';
    const { bin, name } = read('packages/mcp/package.json');
    const server = {
      args: [`node_modules/${name}/${bin['statebloom-mcp'].replace('./', '')}`],
      command: 'node',
    };
    expect(read(`${template}/.mcp.json`).mcpServers.statebloom).toEqual(server);
    expect(read(`${template}/.vscode/mcp.json`).servers.statebloom).toMatchObject(server);
    expect(read(`${template}/package.json`).devDependencies).toHaveProperty([name]);
  });

  it('prints next steps for the package manager that launched it', () => {
    expect(detectPackageManager('pnpm/11.13.1 npm/? node/v24.4.0 darwin arm64')).toBe('pnpm');
    expect(detectPackageManager('yarn/4.9.0 npm/? node/v24.4.0')).toBe('yarn');
    expect(detectPackageManager('bun/1.3.0 npm/? node/v24.4.0')).toBe('bun');
    expect(detectPackageManager('npm/11.4.0 node/v24.4.0')).toBe('npm');
    expect(detectPackageManager(undefined)).toBe('npm');
    expect(nextSteps('app', 'pnpm/11.13.1 npm/? node/v24.4.0')).toEqual([
      '',
      'Next steps:',
      '  cd app',
      '  pnpm install',
      '  pnpm dev',
      '',
    ]);
    expect(nextSteps('app', undefined)).toContain('  npm run dev');
  });
});
