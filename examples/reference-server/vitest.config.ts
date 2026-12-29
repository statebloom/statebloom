import { defineConfig, mergeConfig } from 'vitest/config';
import rootConfig, { scaledTimeout } from '../../vitest.config.ts';

// The conformance suite runs over real HTTP, and the browser test boots PGlite in each tab.
export default mergeConfig(
  rootConfig,
  defineConfig({
    test: { testTimeout: scaledTimeout(30_000), hookTimeout: scaledTimeout(30_000) },
  })
);
