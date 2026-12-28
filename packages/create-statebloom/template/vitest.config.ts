import { defineConfig } from 'vitest/config';

// Tests run in Node. A file that needs a DOM starts with `// @vitest-environment happy-dom`.
//
// `globals: true` is required: `registerAutoCleanup()` from @statebloom/testing looks up the global
// `afterEach` when it is called, and throws without one.
export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.test.ts'],
  },
});
