// Per-test deadlines in this package's test files, stretched by the host budget.
//
// The scale is parsed once, by scripts/lib/timeout-scale.ts, which package source must not import.
// The root vitest.config.ts hands the parsed value to every worker through `provide` (this
// package's config `mergeConfig`s it); this file only reads it back and multiplies. Outside a gate
// the scale is 1, so a deadline is exactly the literal written at the call site.
//
// Deadlines only (fail-if-it-hangs bounds). Never pass a timing assertion through this: a perf
// budget or a "responds within N ms" measures the thing under test, and scaling it would hide the
// regression it exists to catch.
import { inject } from 'vitest';

declare module 'vitest' {
  interface ProvidedContext {
    /** `STATEBLOOM_TIMEOUT_SCALE` as parsed by scripts/lib/timeout-scale.ts: an integer 1–8. */
    timeoutScale: number;
  }
}

/** `ms`, stretched by the host budget. For deadlines only, never for timing assertions. */
export function scaledTimeout(ms: number): number {
  const scale = inject('timeoutScale');
  // A config that forgot `provide` would otherwise yield NaN, which vitest reads as no timeout.
  if (!Number.isInteger(scale) || scale < 1) {
    throw new Error(
      `timeoutScale was not provided (got ${String(scale)}): run this file under the package's ` +
        'vitest config, which merges the root config whose `provide` carries it'
    );
  }
  return ms * scale;
}
