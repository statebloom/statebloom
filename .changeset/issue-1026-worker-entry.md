---
'@statebloom/store': minor
'create-statebloom': patch
---

**Breaking:** the new entry `@statebloom/store/worker` has what the module of a store worker imports beside `@statebloom/store` (#1026): `createStoreCore`, `runStoreCore`, `createQueryBuilder`, and the types `StoreRequest`, `StoreEvent`, `StoreCore`, `StoreCoreOptions`, `StoreSession`, `StoreAuth`, `StoreTables`, `StoreTable`, `ProjectRule` and `PgliteEngine`. An application needs nothing from `@statebloom/store/internal` any more.

`@statebloom/store/internal` no longer has these names, and no longer repeats those of `@statebloom/store`. It keeps the parts of a store core of your own, and promises no stability.

Migration: import the names above from `@statebloom/store/worker`, and those of the root entry from `@statebloom/store`.
