// scripts/lib/change-scope.mjs: what a change can affect. A wrong answer skips a check that would
// have failed, so anything not known to be harmless has to run everything.
import { describe, expect, it } from 'vitest';
import { galleryAffected, testScope } from '../lib/change-scope.mjs';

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

  it('runs everything as soon as one file is outside documentation and the workspace', () => {
    expect(testScope(['CONTRIBUTING.md', 'site/public/llms.txt'])).toBe('docs');
    expect(testScope(['site/README.md', 'packages/view/src/signals.ts'])).toBe('packages');
    for (const file of ['tsconfig.base.json', 'vitest.config.ts', 'pnpm-lock.yaml', 'justfile']) {
      expect(testScope(['packages/view/src/signals.ts', file]), file).toBe('all');
    }
  });
});
