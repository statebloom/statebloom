// Runs the packaging smoke test. If the exports maps, sideEffects flags, or built dist output of
// @statebloom/view / @statebloom/boundaries / @statebloom/store were broken, `smoke.ts` would
// fail to import or run and this suite would fail; that is the purpose of an isolated consumer.
import { describe, expect, it } from 'vitest';
import {
  PANEL_OPEN_BUDGET_MS,
  buildRegistryWithinBudget,
  makeInMemorySource,
  runReactivitySmoke,
} from './smoke';
import type { BudgetReport } from '@statebloom/view/latency-budget';

describe('generic-core packaging smoke test', () => {
  it('@statebloom/view signals + effect run via the subpath entry', () => {
    expect(runReactivitySmoke()).toEqual([0, 1, 2]);
  });

  it('@statebloom/boundaries ProjectionSource contract composes against an in-memory engine', async () => {
    const source = makeInMemorySource([{ id: 'a' }, { id: 'b' }]);
    const result = await source.query();
    expect(result).toEqual({ count: 2, rows: [{ id: 'a' }, { id: 'b' }], start: 0 });

    let delivered = 0;
    const unsub = source.subscribe(undefined, (delta) => {
      if (delta.kind === 'reset') delivered = delta.result.count;
    });
    expect(delivered).toBe(2);
    unsub();
  });

  it('wraps a real @statebloom/store operation in the latency-budget gate (instrumentation demonstrated)', () => {
    const reports: BudgetReport[] = [];
    const registry = buildRegistryWithinBudget(reports);

    // The kernel object is real and usable...
    registry.register({
      name: 'smoke',
      query: () => Promise.resolve({ count: 0, rows: [], start: 0 }),
      rowEq: (a, b) => a === b,
    });
    expect(registry.names()).toEqual(['smoke']);

    // ...and the budget gate observed exactly one within-budget measurement.
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      name: 'create-projection-registry',
      budgetMs: PANEL_OPEN_BUDGET_MS,
      withinBudget: true,
    });
  });
});
