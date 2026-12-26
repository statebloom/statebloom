// generic-core-consumer: packaging smoke test for the generic-core ESM packages. It proves the
// packaging shape, which is a different axis from examples/reference-consumer (that one proves
// @statebloom/local-first's entity genericity for a non-task entity). Here we assert only that:
//
// 1. All three packages import and run from a workspace with no app coupling: the only
//      cross-package imports below are @statebloom/view / @statebloom/boundaries /
// @statebloom/local-first (+ the shared @statebloom/core id brands), never an application
// package.
//   2. Both the bare package root and the tree-shakeable subpath entries resolve
//      (`@statebloom/view/signals`, `@statebloom/view/latency-budget`).
//   3. The latency-budget instrumentation works end to end wrapping a real @statebloom/local-first
//      operation.
//
// The imports below are what the smoke test checks: if the exports maps or the built
// dist output were wrong, this module would not type-check or run.

import { signal, effect } from '@statebloom/view/signals'; // subpath entry: proves granular resolution
import { measureBudget, type BudgetReport } from '@statebloom/view/latency-budget'; // subpath entry
import { createProjectionRegistry, type ProjectionRegistry } from '@statebloom/local-first'; // package root
import type { ProjectionResult, ProjectionSource, Unsubscribe } from '@statebloom/boundaries'; // types-only

/** Panel-open ideal budget in milliseconds, expressed as runtime data. */
export const PANEL_OPEN_BUDGET_MS = 100;

/** (1) @statebloom/view reactivity runs: a signal write re-runs a subscribed effect; disposing detaches. */
export function runReactivitySmoke(): readonly number[] {
  const count = signal(0);
  const observed: number[] = [];
  const dispose = effect(() => {
    observed.push(count());
  });
  count.set(1);
  count.set(2);
  dispose();
  count.set(3); // ignored: the effect is detached
  return observed; // [0, 1, 2]
}

/** (2) @statebloom/boundaries's `ProjectionSource` contract, implemented against an in-memory array. Proves
 * the boundary types compose with a real (if trivial) engine outside any application. */
export function makeInMemorySource<Row>(rows: readonly Row[]): ProjectionSource<void, Row> {
  const result: ProjectionResult<Row> = { count: rows.length, rows, start: 0 };
  return {
    query: (): Promise<ProjectionResult<Row>> => Promise.resolve(result),
    subscribe: (_params, onChange): Unsubscribe => {
      onChange({ result, type: 'reset' });
      return () => undefined;
    },
  };
}

/** (3) A real @statebloom/local-first operation wrapped in the latency-budget gate, showing the
 *  instrumentation as working example code, not just a unit test. `reports`
 *  collects the measurement the way a production telemetry sink would. */
export function buildRegistryWithinBudget(reports: BudgetReport[] = []): ProjectionRegistry {
  return measureBudget(
    'create-projection-registry',
    PANEL_OPEN_BUDGET_MS,
    () => createProjectionRegistry(),
    {
      onReport: (r) => reports.push(r),
    }
  );
}
