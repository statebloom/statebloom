// Test fixture: an innocuously named "intermediate" module. A real leak would enter the kernel
// barrel through a hop like this one: its own module path never mentions the forbidden app module,
// so a scan of `index.ts` text for known forbidden module paths cannot see past it. `index.ts` does
// not import it.
export { crewAssignmentAdapter } from './leaked-app-module.js';
export type { DelegationRecord } from './leaked-app-module.js';
