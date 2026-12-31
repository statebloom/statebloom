---
'@statebloom/store': minor
'@statebloom/ui': patch
'@statebloom/devtools': patch
---

**Breaking:** `createStore` of `@statebloom/store` is now `createSyncedStore` (#844). `createLocalStore` keeps its log in
memory, and `createSyncedStore` starts a worker with a database and sync, so the pair says what differs. `StoreOptions`,
`StoreHandle`, `StoreAdmin` and `createOptimisticStore` keep their names. The docs say "synced store" everywhere.
Migration: import and call `createSyncedStore` with the same options.
