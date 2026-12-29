---
'@statebloom/local-first': minor
---

**Breaking:** `BOOT_BUDGET_MS` and `withinBudget` are removed. They were one application's measured boot budget, not a property of the package. The boot phase timings are unchanged: `createBootTimer` (from `@statebloom/local-first/internal`) still reports `engine-ready`, `schema-loaded` and `first-query`, and the `ready` event still carries `timing`. Migration: define your own budget from your application's measurements and compare `timing.totalMs` (or a phase) with it, as the README's "Boot timing" section shows (#210).
