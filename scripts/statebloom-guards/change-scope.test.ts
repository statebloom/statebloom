// scripts/lib/change-scope.mjs: what a change can affect. A wrong answer skips a check that would
// have failed, so anything not known to be harmless has to run everything.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  componentTestsAffected,
  galleryAffected,
  storeAffected,
  macosAffected,
  testScope,
  workspaceClosure,
} from '../lib/change-scope.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

describe('change scope', () => {
  it('skips the gallery only for documentation', () => {
    expect(galleryAffected(['README.md', 'site/src/pages/index.astro', 'guides/a.md'])).toBe(false);
    for (const file of [
      'packages/view/README.md',
      'examples/gallery/src/main.ts',
      'scripts/check-gallery.mjs',
      'pnpm-lock.yaml',
      '.github/workflows/ci.yml',
      '.github/actions/setup/action.yml',
    ]) {
      expect(galleryAffected(['README.md', file]), file).toBe(true);
    }
  });

  it('starts the gallery and the smokes for the brand guide, which the smokes load', () => {
    expect(galleryAffected(['README.md', 'site/brand-guide/brand.json'])).toBe(true);
  });

  it('skips the component tests only for documentation', () => {
    expect(
      componentTestsAffected(['README.md', 'site/src/pages/index.astro', 'adrs/README.md'])
    ).toBe(false);
    for (const file of ['packages/view/README.md', 'pnpm-lock.yaml', 'a-file-nobody-listed']) {
      expect(componentTestsAffected(['README.md', file]), file).toBe(true);
    }
  });

  // A test that starts to read a page or a guide has to add it to the list in change-scope.mjs.
  it('runs the component tests for the documentation they read', () => {
    const tests = execFileSync('git', ['ls-files', '--', 'packages/view', 'packages/ui'], {
      cwd: ROOT,
      encoding: 'utf8',
    })
      .split('\n')
      .filter((file) => file.endsWith('.test.ts'));
    const read = tests.flatMap((file) =>
      [
        ...readFileSync(join(ROOT, file), 'utf8').matchAll(
          /['"`](?:\.\.\/)+((?:adrs|guides|site)\/[^'"`]+|[^/'"`]+\.md)['"`]/g
        ),
      ]
        .map(([quoted]) => relative(ROOT, resolve(ROOT, dirname(file), quoted.slice(1, -1))))
        .filter((path) => !path.startsWith('packages/'))
    );
    expect(read).toContain('site/src/pages/components.astro');
    for (const file of read) expect(componentTestsAffected([file]), file).toBe(true);
  });

  it('starts no macOS job for what those jobs never load', () => {
    expect(
      macosAffected([
        '.github/workflows/screen-reader-evidence.yml',
        'packages/ui/conformance/menu.json',
        'packages/ui/conformance/README.md',
        'scripts/conformance/collect-evidence.mjs',
        'scripts/screen-reader/run.mjs',
        'scripts/statebloom-guards/screen-reader-times.test.ts',
        'scripts/statebloom-guards/screen-reader-excerpts.json',
        'packages/router/src/navigator.ts',
        'examples/router-demo/src/main.ts',
        'site/src/pages/index.astro',
        'CONTRIBUTING.md',
      ])
    ).toEqual({ webkit: false, webkitGallery: false });
  });

  it('starts both macOS jobs for component, gallery, browser-test and CI code', () => {
    for (const file of [
      'packages/ui/src/select.ts',
      'packages/view/src/signals.ts',
      'packages/core/src/index.ts',
      'examples/gallery/src/main.ts',
      'scripts/check-gallery.mjs',
      'scripts/gallery-check-exceptions.json',
      'scripts/statebloom-guards/design-tokens.mjs',
      'scripts/a-script-nobody-listed.mjs',
      'vitest.browser-mode.ts',
      'pnpm-lock.yaml',
      '.github/workflows/ci.yml',
      '.github/actions/setup/action.yml',
    ]) {
      const scope = macosAffected(['scripts/screen-reader/run.mjs', file]);
      expect(scope, file).toEqual({ webkit: true, webkitGallery: true });
    }
  });

  it('runs only the macOS job with the docs search for the code of the docs site', () => {
    for (const file of ['site/src/components/Search.astro', 'scripts/a.mjs']) {
      expect(macosAffected([file]).webkit, file).toBe(true);
    }
    expect(macosAffected(['site/src/components/Search.astro']).webkitGallery).toBe(false);
  });

  // A package that joins the dependencies of the components has to leave the list.
  it('runs the macOS jobs for every package the components and the gallery depend on', () => {
    for (const directory of workspaceClosure(ROOT, [
      '@statebloom/view',
      '@statebloom/ui',
      'gallery',
    ])) {
      expect(macosAffected([`${directory}src/a.ts`]).webkit, directory).toBe(true);
    }
  });

  describe('of the tests of store', () => {
    const needed = workspaceClosure(ROOT, ['@statebloom/store']);

    it('is nothing for a change of packages it does not depend on', () => {
      expect(
        storeAffected(
          [
            '.changeset/issue-1-button.md',
            'packages/ui/src/button.ts',
            'packages/ui/package.json',
            'packages/router/src/navigator.ts',
            'packages/a-new-package/src/index.ts',
            'examples/gallery/src/main.ts',
            'scripts/gallery-check-exceptions.json',
            'site/public/llms.txt',
            'benchmarks/baselines/counts.json',
            '.github/workflows/publish.yml',
            'CONTRIBUTING.md',
          ],
          needed
        )
      ).toBe(false);
    });

    it('is everything for a change of the package, its dependencies or shared setup', () => {
      for (const file of [
        'packages/store/src/client.ts',
        'packages/store/README.md',
        'packages/view/src/signals.ts',
        'packages/core/src/index.ts',
        'packages/testing/src/index.ts',
        'pnpm-lock.yaml',
        'pnpm-workspace.yaml',
        'package.json',
        'vitest.config.ts',
        '.node-version',
        '.github/workflows/ci.yml',
        'scripts/ci-scope.mjs',
        'scripts/lib/change-scope.mjs',
        'a-file-nobody-listed',
      ]) {
        expect(storeAffected(['packages/ui/src/button.ts', file], needed), file).toBe(true);
      }
    });

    it('follows the manifests, through other packages and dev and peer dependencies', () => {
      const root = mkdtempSync(join(tmpdir(), 'statebloom-scope-'));
      const add = (path: string, manifest: object) => {
        mkdirSync(join(root, path), { recursive: true });
        writeFileSync(join(root, path, 'package.json'), JSON.stringify(manifest));
      };
      try {
        add('packages/a', { name: 'a', devDependencies: { b: 'workspace:*', vitest: '^5.0.0' } });
        add('packages/b', { name: 'b', peerDependencies: { c: '^1.0.0' } });
        add('packages/c', { name: 'c', dependencies: { a: 'workspace:*' } });
        add('packages/d', { name: 'd', dependencies: { a: 'workspace:*' } });
        add('examples/e', { name: 'e', dependencies: { missing: 'workspace:*' } });
        expect([...workspaceClosure(root, ['a'])]).toEqual([
          'packages/a/',
          'packages/b/',
          'packages/c/',
        ]);
        expect(() => workspaceClosure(root, ['e'])).toThrow('missing');
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    });

    // What change-scope.mjs lists as not loaded by them. The scripts a manifest names run at publish.
    it('leaves out only directories that those packages do not load from', () => {
      const files = execFileSync('git', ['ls-files', '--', ...needed], {
        cwd: ROOT,
        encoding: 'utf8',
      });
      const loads = files
        .split('\n')
        .filter((file) => /\.(?:[cm]?[jt]s|json)$/.test(file) && !file.endsWith('/package.json'))
        .filter((file) =>
          /['"`](?:\.\.\/)+(?:adrs|benchmarks|docs-deploy|examples|guides|scripts|site)\//.test(
            readFileSync(join(ROOT, file), 'utf8')
          )
        );
      expect(loads).toEqual([]);
    });
  });

  it('runs everything as soon as one file is outside documentation and the workspace', () => {
    expect(testScope(['CONTRIBUTING.md', 'site/public/llms.txt'])).toBe('docs');
    expect(testScope(['site/README.md', 'packages/view/src/signals.ts'])).toBe('packages');
    for (const file of ['tsconfig.base.json', 'vitest.config.ts', 'pnpm-lock.yaml', 'justfile']) {
      expect(testScope(['packages/view/src/signals.ts', file]), file).toBe('all');
    }
  });
});
