---
'@statebloom/store': minor
'@statebloom/view': patch
'create-statebloom': patch
---

**Breaking:** `createLocalStore`'s `signalFactory` option is required, and `createLocalStore` throws a `TypeError` naming both choices when it is missing (#67). Before, a store created without it fell back to a holder that does not track reads, so a `computed`, `effect` or `defineView` template that read `store.project(id)` never re-ran, with no error. `@statebloom/store` now exports that holder as `plainSignalFactory`. The store README, `@statebloom/view`'s `AGENT_GUIDE.md` and the scaffold's `AGENTS.md` and README document the option. Migration: pass `signalFactory: signal` with `signal` from `@statebloom/view`; a store read only through `subscribe()` passes `signalFactory: plainSignalFactory`.
