import { defineConfig, mergeConfig } from 'vitest/config';
import rootConfig, { scaledTimeout } from '../../vitest.config.ts';

// The end-to-end suite boots an in-memory PGlite Postgres per test (engine open + schema load +
// overlay queries), which routinely exceeds vitest's 5s default on constrained CI runners. Give
// these tests the same CI headroom @statebloom/local-first uses for the engine they exercise.
export default mergeConfig(
  rootConfig,
  defineConfig({
    test: {
      //: scaled by the host budget (scripts/lib/timeout-scale.ts); 30s outside a gate.
      testTimeout: scaledTimeout(30_000),
      hookTimeout: scaledTimeout(30_000),
    },
  })
);
