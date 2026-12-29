// Test fixture for index.guard.test.ts: shows that the structural export-surface guard catches a
// leak that arrives through an intermediate re-export hop, and a type-only leak that never exists
// at runtime. This module stands in for a hypothetical app-specific module (e.g. something under
// `./projection/*`) that must never be reachable from the generic `@statebloom/store`
// barrel. `index.ts` does not import it.
export function crewAssignmentAdapter(): boolean {
  return true;
}

export type DelegationRecord = { readonly id: string };
