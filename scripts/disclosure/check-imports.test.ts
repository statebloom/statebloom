// Negative controls for scripts/disclosure/check-imports.mjs: the check runs as a real process
// against a fixture repository and must fail on each planted violation and pass without it.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-imports.mjs');
const scratch = mkdtempSync(join(tmpdir(), 'statebloom-imports-'));
let fixtureCount = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
// A call `fn('spec')`, assembled so this file holds no call the check would read when it scans the
// repository.
const call = (fn: string, spec: string) => `${fn}('${spec}')`;

/** A workspace: a private root with tooling, a published package and a private example. */
const BASE: Record<string, string> = {
  'package.json': json({
    name: 'acme-workspace',
    private: true,
    devDependencies: { vitest: '^5' },
  }),
  'packages/widgets/package.json': json({
    name: '@acme/widgets',
    files: ['dist', '!dist/**/*.test.*'],
    dependencies: { lit: '^3' },
    peerDependencies: { react: '^19' },
    devDependencies: { 'fast-check': '^4', '@types/estree': '^1' },
  }),
  'packages/widgets/tsconfig.json':
    '{\n  // comments are allowed\n  "compilerOptions": { "rootDir": "./src", "outDir": "./dist", },\n  "include": ["src/**/*"]\n}\n',
  'packages/widgets/src/index.ts': [
    "import { html } from 'lit';",
    "import { directive } from 'lit/directive.js';",
    "import type { FC } from 'react';",
    "import { readFileSync } from 'node:fs';",
    "import path from 'path';",
    "import { local } from './local.js';",
    "export * from '@acme/widgets/extra';",
    'export const x = 1;',
  ].join('\n'),
  'packages/widgets/src/local.ts': 'export const local = 1;\n',
  'packages/widgets/src/index.test.ts': [
    "import { test } from 'vitest';",
    "import fc from 'fast-check';",
    "import type { Node } from 'estree';",
    "import { demo } from 'demo';",
  ].join('\n'),
  'packages/widgets/scripts/build.mjs': "import { test } from 'vitest';\n",
  'examples/demo/package.json': json({
    name: 'demo',
    private: true,
    dependencies: { '@acme/widgets': 'workspace:*' },
  }),
  'examples/demo/src/main.ts': [
    "import { x } from '@acme/widgets';",
    "import { test } from 'vitest';",
    `const lazy = await ${call('import', '@acme/widgets')};`,
    'const text = `',
    "import { y } from '${name}';",
    '`;',
  ].join('\n'),
};

function fixture(overrides: Record<string, string | null> = {}): string {
  fixtureCount += 1;
  const root = join(scratch, `f${fixtureCount}`);
  mkdirSync(root, { recursive: true });
  for (const [rel, content] of Object.entries({ ...BASE, ...overrides })) {
    if (content === null) continue;
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

function check(args: string[]) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, out: `${result.stdout}${result.stderr}` };
}

describe('check-imports', () => {
  it('passes a workspace whose imports all resolve', () => {
    const result = check([fixture()]);
    expect(result.out).toContain('code files clean');
    expect(result.status).toBe(0);
  });

  it.each([
    {
      name: 'an undeclared package in tooling',
      file: 'packages/widgets/scripts/build.mjs',
      content: "import x from 'left-pad';\n",
      expected: "packages/widgets/scripts/build.mjs:1: 'left-pad' imports left-pad",
    },
    {
      name: 'an undeclared require()',
      file: 'examples/demo/src/main.ts',
      content: `const x = ${call('require', 'left-pad/sub')};\n`,
      expected: "examples/demo/src/main.ts:1: 'left-pad/sub' imports left-pad",
    },
    {
      name: 'an undeclared dynamic import',
      file: 'examples/demo/src/main.ts',
      content: `\nconst x = await ${call('import', '@other/thing')};\n`,
      expected: "examples/demo/src/main.ts:2: '@other/thing' imports @other/thing",
    },
    {
      name: 'a multi-line import statement',
      file: 'examples/demo/src/main.ts',
      content: "import {\n  a,\n  b,\n} from 'left-pad';\n",
      expected: "examples/demo/src/main.ts:4: 'left-pad' imports left-pad",
    },
    {
      name: 'a devDependency in a shipped file',
      file: 'packages/widgets/src/index.ts',
      content: "import fc from 'fast-check';\n",
      expected:
        "'fast-check' imports fast-check, which packages/widgets/package.json (shipped file",
    },
    {
      name: 'a root-declared package in a shipped file',
      file: 'packages/widgets/src/index.ts',
      content: "import { test } from 'vitest';\n",
      expected: "'vitest' imports vitest, which packages/widgets/package.json (shipped file",
    },
    {
      name: 'an undeclared workspace package in a shipped file',
      file: 'packages/widgets/src/index.ts',
      content: "import { x } from 'demo';\n",
      expected: "'demo' imports demo, which packages/widgets/package.json (shipped file",
    },
    {
      name: 'a relative import that leaves the repository',
      file: 'examples/demo/src/main.ts',
      content: "import x from '../../../../outside.js';\n",
      expected: "relative import '../../../../outside.js' leaves the repository",
    },
    {
      name: 'a subpath import without `imports`',
      file: 'examples/demo/src/main.ts',
      content: "import x from '#internal';\n",
      expected: "'#internal' is a subpath import",
    },
    {
      name: 'an unknown scheme',
      file: 'examples/demo/src/main.ts',
      content: "import x from 'virtual:thing';\n",
      expected: "uses the 'virtual:' scheme",
    },
    {
      name: 'a wrapped import()',
      file: 'examples/demo/src/main.ts',
      content: ['const m = await import(', "  'left-pad'", ');', ''].join('\n'),
      expected: "examples/demo/src/main.ts:2: 'left-pad' imports left-pad",
    },
    {
      name: 'a wrapped require()',
      file: 'examples/demo/src/main.ts',
      content: ['const m = require(', "  'left-pad'", ');', ''].join('\n'),
      expected: "examples/demo/src/main.ts:2: 'left-pad' imports left-pad",
    },
    {
      name: 'a comment inside import()',
      file: 'examples/demo/src/main.ts',
      content: `const n = await ${['import(', "/* @vite-ignore */ 'is-even')"].join('')};\n`,
      expected: "examples/demo/src/main.ts:1: 'is-even' imports is-even",
    },
    {
      name: 'a comment with an apostrophe inside import braces',
      file: 'examples/demo/src/main.ts',
      content: ['import {', "  a, // the caller's", "} from 'is-odd';", ''].join('\n'),
      expected: "examples/demo/src/main.ts:3: 'is-odd' imports is-odd",
    },
    {
      name: 'an import after markup that opens a comment',
      file: 'examples/demo/src/page.astro',
      content: `<p>packages/*</p>\n<script>\n  await ${call('import', 'left-pad')};\n</script>\n`,
      expected: "examples/demo/src/page.astro:3: 'left-pad' imports left-pad",
    },
  ])('reports $name', ({ file, content, expected }) => {
    const result = check([fixture({ [file]: content })]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(expected);
  });

  it('passes a test file in a shipped package that imports root tooling', () => {
    const result = check([fixture({ 'packages/widgets/src/a.test.ts': "import 'vitest';\n" })]);
    expect(result.status).toBe(0);
  });

  it('checks a shipped nested project against its own manifest alone', () => {
    const files = {
      'packages/widgets/package.json': json({
        name: '@acme/widgets',
        files: ['dist', 'template'],
        dependencies: { lit: '^3' },
        peerDependencies: { react: '^19' },
        devDependencies: { 'fast-check': '^4', '@types/estree': '^1' },
      }),
      'packages/widgets/template/package.json': json({
        name: 'app',
        private: true,
        devDependencies: { vite: '^8' },
      }),
      'packages/widgets/template/vite.config.ts': "import { defineConfig } from 'vite';\n",
    };
    expect(check([fixture(files)]).status).toBe(0);
    const planted = {
      ...files,
      'packages/widgets/template/main.ts': "import { html } from 'lit';\n",
    };
    const result = check([fixture(planted)]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(
      "'lit' imports lit, which packages/widgets/template/package.json (shipped project)"
    );
  });

  it.each([
    ['a workspace: range to a package the repository lacks', { '@acme/gone': 'workspace:*' }],
    ['a workspace: alias to a package the repository lacks', { x: 'workspace:@acme/gone@*' }],
    ['a file: range outside the repository', { x: 'file:../../../elsewhere' }],
    ['a link: range outside the repository', { x: 'link:/opt/elsewhere' }],
    ['a workspace: path outside the repository', { x: 'workspace:../../../elsewhere' }],
  ])('reports %s', (_name, dependencies) => {
    const manifest = json({ name: 'demo', private: true, dependencies });
    const result = check([fixture({ 'examples/demo/package.json': manifest })]);
    expect(result.status).toBe(1);
    expect(result.stdout).toMatch(/^examples\/demo\/package\.json: dependencies /m);
  });

  it('passes file:, link: and workspace: ranges inside the repository', () => {
    const dependencies = {
      '@acme/widgets': 'workspace:^',
      a: 'file:../../packages/widgets',
      b: 'link:../../packages/widgets',
      c: 'workspace:@acme/widgets@*',
    };
    const manifest = json({ name: 'demo', private: true, dependencies });
    expect(check([fixture({ 'examples/demo/package.json': manifest })]).status).toBe(0);
  });

  describe('allowlist', () => {
    const ALLOW = 'scripts/disclosure/imports-exceptions.tsv';
    const planted = {
      'examples/demo/src/gen.ts': "const src = `\nimport x from 'left-pad';\n`;\n",
    };

    it('accepts a listed import', () => {
      const root = fixture({ ...planted, [ALLOW]: 'examples/demo/src/gen.ts\tleft-pad\tWhy.\n' });
      const result = check([root]);
      expect(result.status).toBe(0);
      expect(result.out).toContain(
        "allowed: examples/demo/src/gen.ts 'left-pad' 1 import(s): Why."
      );
    });

    it('fails on a stale row', () => {
      const root = fixture({ [ALLOW]: '# header\nexamples/demo/src/gen.ts\tleft-pad\tWhy.\n' });
      const result = check([root]);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain(`${ALLOW}:2: [stale-allow] examples/demo/src/gen.ts`);
    });

    it('never accepts a manifest finding', () => {
      const manifest = json({ name: 'demo', private: true, dependencies: { x: 'file:/opt' } });
      const root = fixture({
        'examples/demo/package.json': manifest,
        [ALLOW]: 'examples/demo/package.json\tx\tWhy.\n',
      });
      expect(check([root]).status).toBe(1);
    });

    it("ignores the tree's own allowlist when --allow names another file", () => {
      const root = fixture({ ...planted, [ALLOW]: 'examples/demo/src/gen.ts\tleft-pad\tSelf.\n' });
      const base = join(root, 'base-allow.tsv');
      writeFileSync(base, '# no rows\n');
      const result = check(['--allow', base, root]);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("examples/demo/src/gen.ts:2: 'left-pad' imports left-pad");
    });

    it('reports a stale row without failing under --allow-stale', () => {
      const root = fixture();
      const base = join(root, 'base-allow.tsv');
      writeFileSync(base, 'examples/demo/src/gen.ts\tleft-pad\tWhy.\n');
      const result = check(['--allow', base, '--allow-stale', root]);
      expect(result.status).toBe(0);
      expect(result.out).toContain("[stale-allow] examples/demo/src/gen.ts imports no 'left-pad'");
      expect(check(['--allow', base, root]).status).toBe(1);
    });

    it('exits 2 on a malformed row', () => {
      expect(
        check([fixture({ ...planted, [ALLOW]: 'examples/demo/src/gen.ts\tleft-pad\n' })]).status
      ).toBe(2);
    });
  });

  it.each([
    ['no directory', []],
    ['an unknown flag', ['--strict', '.']],
    ['a missing directory', [join(scratch, 'nowhere')]],
  ])('exits 2 on %s', (_name, args) => {
    expect(check(args).status).toBe(2);
  });

  it('exits 2 on an unreadable package.json', () => {
    expect(check([fixture({ 'examples/demo/package.json': '{ nope' })]).status).toBe(2);
  });

  it('exits 2 on a tree with no code file', () => {
    fixtureCount += 1;
    const root = join(scratch, `f${fixtureCount}`);
    mkdirSync(root);
    writeFileSync(join(root, 'README.md'), '# x\n');
    expect(check([root]).status).toBe(2);
  });
});
