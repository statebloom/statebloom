// scripts/lib/change-scope.mjs: what a change can affect. A wrong answer skips a check that would
// have failed, so anything not known to be harmless has to run everything.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { galleryAffected, macosAffected, testScope } from '../lib/change-scope.mjs';

describe('change scope', () => {
  it('skips the gallery only for documentation', () => {
    expect(galleryAffected(['README.md', 'site/src/pages/index.astro', 'guides/a.md'])).toBe(false);
    for (const file of [
      'packages/view/README.md',
      'examples/gallery/src/main.ts',
      'scripts/check-gallery.mjs',
      'pnpm-lock.yaml',
      '.github/workflows/ci.yml',
    ]) {
      expect(galleryAffected(['README.md', file]), file).toBe(true);
    }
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
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const manifests = new Map(
      ['packages', 'examples'].flatMap((group) =>
        readdirSync(resolve(root, group))
          .filter((name) => existsSync(resolve(root, group, name, 'package.json')))
          .map((name) => {
            const file = resolve(root, group, name, 'package.json');
            const manifest = JSON.parse(readFileSync(file, 'utf8'));
            return [manifest.name as string, { manifest, path: `${group}/${name}` }] as const;
          })
      )
    );
    const needed = new Set(['@statebloom/view', '@statebloom/ui', 'gallery']);
    for (const name of needed) {
      const { manifest, path } = manifests.get(name)!;
      expect(macosAffected([`${path}/src/a.ts`]).webkit, name).toBe(true);
      for (const dependency of Object.keys({
        ...manifest.dependencies,
        ...manifest.devDependencies,
        ...manifest.peerDependencies,
      })) {
        if (manifests.has(dependency)) needed.add(dependency);
      }
    }
  });

  it('runs everything as soon as one file is outside documentation and the workspace', () => {
    expect(testScope(['CONTRIBUTING.md', 'site/public/llms.txt'])).toBe('docs');
    expect(testScope(['site/README.md', 'packages/view/src/signals.ts'])).toBe('packages');
    for (const file of ['tsconfig.base.json', 'vitest.config.ts', 'pnpm-lock.yaml', 'justfile']) {
      expect(testScope(['packages/view/src/signals.ts', file]), file).toBe('all');
    }
  });
});
