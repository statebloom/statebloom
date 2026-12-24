import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import rootConfig, { scaledTimeout } from '../../vitest.config.ts';
import { SITE_DEPENDENCY_TESTS } from './site-dependency-tests.ts';

// `pnpm run test:site`: the site tests that need site/node_modules (see site-dependency-tests.ts).
// The docs-build job runs it after `build:site`, which installs them.
export default defineConfig({
  ...rootConfig,
  root: resolve(dirname(fileURLToPath(import.meta.url)), '../..'),
  test: {
    ...rootConfig.test,
    include: SITE_DEPENDENCY_TESTS,
    testTimeout: scaledTimeout(60_000),
  },
});
