import { defineConfig, mergeConfig } from 'vitest/config';
import rootConfig from '../../vitest.config.ts';

export default mergeConfig(
  rootConfig,
  defineConfig({ test: { hookTimeout: 60_000, include: ['src/**/*.test.ts'], testTimeout: 120_000 } })
);
