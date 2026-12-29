// reference-consumer's own tests, on the engine `SPIKE_ENGINE` names.
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vitest/config';
import rootConfig from '../reference-consumer/vitest.config.ts';
import { engineSwap } from '../reference-consumer/src/engine-swap.ts';

export default mergeConfig(
  rootConfig,
  defineConfig({
    plugins: [engineSwap()],
    // The cache on disk does not know `SPIKE_ENGINE`, and would give the modules of the run before.
    test: { fsModuleCache: false },
    root: fileURLToPath(new URL('../reference-consumer', import.meta.url)),
  })
);
