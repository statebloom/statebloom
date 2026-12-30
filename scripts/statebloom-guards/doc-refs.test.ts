// scripts/lib/doc-refs.mjs and its use in scripts/check-prose.mjs: a shipped
// doc that names a file or a `just` recipe the repository lacks must fail, and a doc that names
// real ones must pass.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  evaluateReferences,
  extractReferences,
  justRecipes,
  lowerReferenceBaseline,
  missingReferences,
} from '../lib/doc-refs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CHECK = resolve(HERE, '../check-prose.mjs');
const scratch = mkdtempSync(join(tmpdir(), 'doc-refs-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let count = 0;
function fixture(files: Record<string, string>): string {
  count += 1;
  const root = join(scratch, `f${count}`);
  mkdirSync(root, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

const run = (root: string) => {
  const result = spawnSync(
    process.execPath,
    [
      CHECK,
      '--root',
      root,
      '--exceptions',
      join(root, 'prose-exceptions.json'),
      '--refs-exceptions',
      join(root, 'refs-exceptions.json'),
    ],
    { encoding: 'utf8' }
  );
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
};

const JUSTFILE =
  'build:\n    pnpm build\n\n# Lint\nlint-all: build\n    pnpm lint\n\nalias l := lint-all\n';
const names = new Set(['real-file.ts', 'guide.md']);
const context = { root: '/nonexistent', names, recipes: justRecipes(JUSTFILE) };

describe('justRecipes', () => {
  it('reads recipes and aliases, not settings or imports', () => {
    const recipes = justRecipes(`set shell := ['sh']\nimport? 'private.just'\n${JUSTFILE}`);
    expect([...recipes].sort()).toEqual(['build', 'l', 'lint-all']);
  });
});

describe('extractReferences', () => {
  it('finds `just` recipes in inline code, wrapped inline code and fenced blocks', () => {
    const doc = [
      'Run `just build`, or (`just',
      'lint-all`).',
      '',
      '```sh',
      'just nope',
      '```',
    ].join('\n');
    const refs = extractReferences('README.md', doc).filter((r) => r.kind === 'just');
    expect(refs.map((r) => r.ref)).toEqual(['build', 'lint-all', 'nope']);
  });

  it('finds repository paths and bare file names, and skips globs, placeholders and URLs', () => {
    const doc = [
      '`scripts/a.mjs:12`, `packages/x/*.ts`, `site/${name}`, `https://x.dev/scripts/b.mjs`,',
      '`hello-view.ts`, `a/dist/b.js`, `CLAUDE.md`',
    ].join('\n');
    const refs = extractReferences('README.md', doc).map((r) => `${r.kind}:${r.ref}`);
    expect(refs).toEqual(['path:scripts/a.mjs', 'name:hello-view.ts']);
  });

  it('reads <code> in Astro pages', () => {
    const refs = extractReferences('p.astro', '<p>See <code>scripts/a.mjs</code>.</p>');
    expect(refs.map((r) => r.ref)).toEqual(['scripts/a.mjs']);
  });
});

describe('missingReferences', () => {
  it('reports a recipe, a file name and a path that do not exist, and accepts ones that do', () => {
    const doc =
      '`just build` `just create-nobuild` `real-file.ts` `hello-view.ts` `scripts/gone.mjs`';
    const missing = missingReferences('README.md', doc, context).map((m) => `${m.kind}:${m.ref}`);
    expect(missing).toEqual(['just:create-nobuild', 'name:hello-view.ts', 'path:scripts/gone.mjs']);
  });
});

describe('baseline', () => {
  const misses = new Map([
    ['a.md', [{ kind: 'name', ref: 'old.ts', line: 3 }]],
    ['b.md', [{ kind: 'just', ref: 'fresh', line: 1 }]],
  ]);

  it('lets a listed miss pass, fails a new one, and fails an entry that is fixed', () => {
    const baseline = { 'a.md': ['name:old.ts'], 'c.md': ['name:fixed.ts'] };
    const violations = evaluateReferences(misses, baseline);
    expect(violations.map((v) => `${v.path} ${v.kind}:${v.ref} stale=${v.stale}`)).toEqual([
      'b.md just:fresh stale=false',
      'c.md name:fixed.ts stale=true',
    ]);
  });

  it('only ever drops entries', () => {
    const lowered = lowerReferenceBaseline(misses, { 'a.md': ['name:old.ts', 'name:gone.ts'] });
    expect(lowered).toEqual({ 'a.md': ['name:old.ts'] });
  });
});

describe('check-prose', () => {
  it('fails a README that names a recipe and a file the repository does not have', () => {
    const root = fixture({
      justfile: JUSTFILE,
      'prose-exceptions.json': '{"files":{}}',
      'refs-exceptions.json': '{"references":{}}',
      'README.md': 'Run `just create-nobuild`, see `scripts/gone.mjs` and `hello-view.ts`.\n',
    });
    const { status, out } = run(root);
    expect(status).toBe(1);
    expect(out).toContain('README.md:1: `just create-nobuild` is not a recipe in the justfile');
    expect(out).toContain('`scripts/gone.mjs` does not exist');
    expect(out).toContain('`hello-view.ts` is not the name of any file in the repository');
  });

  it('passes a README whose recipes and files exist', () => {
    const root = fixture({
      justfile: JUSTFILE,
      'scripts/real.mjs': '',
      'src/real-file.ts': '',
      'prose-exceptions.json': '{"files":{}}',
      'refs-exceptions.json': '{"references":{}}',
      'README.md': 'Run `just build`, see `scripts/real.mjs` and `real-file.ts`.\n',
    });
    expect(run(root).status).toBe(0);
  });
});
