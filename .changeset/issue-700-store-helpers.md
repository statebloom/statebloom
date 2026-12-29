---
'@statebloom/testing': minor
'@statebloom/view': patch
'create-statebloom': patch
---

`@statebloom/testing` has helpers for the tests of an application's store (#700). `scriptedSubmitPort(...answers)` answers each write as the test says, `pushedSyncSource()` delivers the rows the test pushes, and `storeSettled(store)` waits until every write has its answer. They work with the synced store and with `createLocalStore`. The store test of a new project uses them, and the skill for coding agents lists them.
