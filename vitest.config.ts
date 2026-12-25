import { defineConfig } from 'vitest/config';

// The shared Vitest config. Vitest 5 does not look for a config in ancestor directories, so every
// package and example `vitest.config.ts` imports this file and `mergeConfig`s it.

const MAX_TIMEOUT_SCALE = 8;

function parseTimeoutScale(raw: string | undefined): number {
  if (raw === undefined || !/^[1-9]\d*$/.test(raw)) return 1;
  return Math.min(Number(raw), MAX_TIMEOUT_SCALE);
}

/**
 * Multiplier for test deadlines on a loaded machine: `STATEBLOOM_TIMEOUT_SCALE`, an integer 1-8.
 * Unset (or invalid) means 1, so every deadline is exactly its literal. Deadlines only; never scale
 * a timing assertion.
 */
export const TIMEOUT_SCALE: number = parseTimeoutScale(process.env.STATEBLOOM_TIMEOUT_SCALE);

/** `ms`, stretched by `TIMEOUT_SCALE`. */
export function scaledTimeout(ms: number): number {
  return Math.round(ms * TIMEOUT_SCALE);
}

export default defineConfig({
  test: {
    testTimeout: scaledTimeout(5000),
    hookTimeout: scaledTimeout(10_000),
    // `expect.poll` and `expect.element` without a timeout of their own.
    expect: { poll: { timeout: scaledTimeout(1000) } },
    // Test files read the scale back with `inject('timeoutScale')` for their own deadlines.
    provide: { timeoutScale: TIMEOUT_SCALE },
    coverage: {
      include: ['packages/*/src/**'],
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
    environment: 'node',
    exclude: ['**/node_modules/**', 'dist', '.git'],
    maxWorkers: 4,
    globals: true,
    include: [
      'src/**/*.{test,spec}.{ts,tsx}',
      'packages/*/src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
      // A package-root test beside a generated artifact (e.g. `packages/ui/styles.node.test.ts`). Vite's
      // root is the cwd, which is the package directory for every per-package run.
      '*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
    ],
    pool: 'forks',
    server: {
      deps: {
        inline: [/packages\/.*\/src/],
      },
    },
  },
});
