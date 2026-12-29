import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import rootConfig, { scaledTimeout } from '../../vitest.config.ts';
import { SITE_DEPENDENCY_TESTS } from './site-dependency-tests.ts';

// `pnpm run test:guards`: the guards' negative controls, and those of the disclosure checks in
// scripts/disclosure/, and the unit tests of the benchmark harness (its summary, threshold, order and
// preflight) and of the agent eval. The root config's `include` covers package
// sources only, so this config narrows it to this directory. Each case starts the guard as a
// process (@tailwindcss/cli among them), hence the longer deadline.
// The guards job installs the root workspace only, not site/, so a site test that imports a site
// dependency cannot run here: `SITE_DEPENDENCY_TESTS` names them and vitest.site.config.ts runs them
// in the docs-build job, after `build:site` has installed site/node_modules.
export default defineConfig({
  ...rootConfig,
  root: resolve(dirname(fileURLToPath(import.meta.url)), '../..'),
  test: {
    ...rootConfig.test,
    include: [
      'scripts/statebloom-guards/**/*.test.ts',
      'scripts/disclosure/**/*.test.ts',
      'benchmarks/harness/*.test.ts',
      'benchmarks/agents/harness/*.test.ts',
      'site/scripts/**/*.test.mjs',
    ],
    exclude: [...(rootConfig.test?.exclude ?? []), ...SITE_DEPENDENCY_TESTS],
    testTimeout: scaledTimeout(60_000),
  },
});
