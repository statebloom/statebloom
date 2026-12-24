import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vitest/config';
import rootConfig, { scaledTimeout } from '../../vitest.config.ts';

// @statebloom/local-first's suite boots an in-memory PGlite Postgres per test (engine open + schema
// load + queries), which routinely exceeds vitest's 5s default on CI's constrained runners, so these
// tests get the same CI headroom as the host app, whose engine they exercise. Performance budgets are
// asserted separately against measured durations, not through this per-test deadline.
const here = path.dirname(fileURLToPath(import.meta.url));

export default mergeConfig(
  rootConfig,
  defineConfig({
    test: {
      //: `isolate: false` reuses one worker across test files (no per-file worker spawn). Trialled
      // in a Docker container (2 CPUs): passed fixed order and 3 shuffled seeds.
      isolate: false,
      //: scaled by the host budget (scripts/lib/timeout-scale.ts); 30s outside a gate.
      testTimeout: scaledTimeout(30_000),
      hookTimeout: scaledTimeout(30_000),
      // The concurrent cases (data-dir.browser.test.ts) each run a browser. With five at once, a
      // hosted runner took over a minute to boot a store, past `createStore`'s own deadline.
      maxConcurrency: 2,
      // Boot each in-memory PGlite from a once-per-file initdb template (see the file).
      setupFiles: [path.join(here, 'test/pglite-template.setup.ts')],
    },
  })
);
