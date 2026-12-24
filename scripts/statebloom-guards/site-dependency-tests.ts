// Site tests that import a dependency of site/ (a separate npm project). The guards job installs only
// the root workspace, so vitest.config.ts leaves them out and vitest.site.config.ts runs them
// (`pnpm run test:site`, in the docs-build job after `build:site`).
export const SITE_DEPENDENCY_TESTS = [
  'site/scripts/lib/html-to-markdown.test.mjs',
  'site/scripts/lib/ts-extract.test.mjs',
];
