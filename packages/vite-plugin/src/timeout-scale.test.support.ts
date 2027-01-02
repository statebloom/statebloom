// Test-only helper: per-test deadlines stretched by the host budget. The root vitest config
// hands the parsed `STATEBLOOM_TIMEOUT_SCALE` to every worker through `provide`; this reads it back and
// multiplies. Outside a gate the scale is 1, so a deadline is exactly the literal at the call site.
// The `.test.` in the name keeps the compiled file out of the published package (`files`:
// `!dist/**/*.test.*`), and the name does not match Vitest's `*.test.ts` include.
//
// Deadlines only (fail-if-it-hangs bounds). Never pass a timing assertion through this.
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
      `timeoutScale was not provided (got ${String(scale)}): run this file under a vitest config ` +
        'that merges the root config, whose `provide` carries it'
    );
  }
  return ms * scale;
}
