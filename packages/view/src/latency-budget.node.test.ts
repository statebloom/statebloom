// Node only: the ambient default is read from `process.env`, which a browser does not have.
// Latency-budget instrumentation. The gate follows the codebase's "fail loud in dev/test, calm in
// production" precedent: a strict-mode overrun throws a descriptive error; a
// lenient-mode overrun reports the fact and degrades calmly.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setBudgetMode } from './latency-budget.js';

afterEach(() => {
  setBudgetMode('strict');
});

// Under `NODE_ENV === 'test'` the module's ambient default is `lenient`, unless `PERF_STRICT=1` opts
// into strict mode. Under the parallel
// vitest/turbo `test` run, CPU contention across many concurrently building/testing packages
// can push a real (unmocked) wall-clock measurement in a functional test past its budget; in strict
// mode an application's gate then throws on noise, not on a regression. (The grid's own
// `grid-key-handler` gate is always lenient: `virtual-list.budget-mode.test.ts`.) These tests
// re-evaluate the module fresh (via
// `vi.resetModules()` + a dynamic re-import) against the real, un-overridden `process.env`, so they
// exercise `detectDefaultMode()` itself rather than the `setBudgetMode` escape hatch covered above.
describe('ambient default mode under NODE_ENV=test', () => {
  // No `@types/node` in this package's tsconfig (types are read via the same untyped `globalThis`
  // cast `detectDefaultMode()` itself uses), so go through the same seam here rather than the
  // ambient `process` global.
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  const originalNodeEnv = env?.NODE_ENV;
  const originalPerfStrict = env?.PERF_STRICT;

  afterEach(() => {
    if (!env) return;
    if (originalNodeEnv === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = originalNodeEnv;
    if (originalPerfStrict === undefined) delete env.PERF_STRICT;
    else env.PERF_STRICT = originalPerfStrict;
  });

  it("defaults to lenient under vitest's ambient NODE_ENV=test with no PERF_STRICT set", async () => {
    expect(env?.NODE_ENV).toBe('test'); // vitest's real ambient value, not simulated
    if (env) delete env.PERF_STRICT;
    vi.resetModules();
    const fresh = await import('./latency-budget.js');
    expect(fresh.getBudgetMode()).toBe('lenient'); //
  });

  it('opts back into strict when PERF_STRICT=1 is set alongside NODE_ENV=test', async () => {
    if (env) {
      env.NODE_ENV = 'test';
      env.PERF_STRICT = '1';
    }
    vi.resetModules();
    const fresh = await import('./latency-budget.js');
    expect(fresh.getBudgetMode()).toBe('strict'); //
  });
});

// A span that records its lifecycle, standing in for `@statebloom/observe`'s `startSpan` result.
