// Test fixture: stands in for `index.ts`. It names only the innocuous `./intermediate` module; the
// origin module never appears in this file's source text, which is how a leak can slip past a
// plain text scan of `index.ts` by routing through an intermediate re-export. The real `index.ts`
// does not import it.
export { crewAssignmentAdapter } from './intermediate.js';
export type { DelegationRecord } from './intermediate.js';
