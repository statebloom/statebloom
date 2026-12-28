---
'@statebloom/local-first': patch
---

A boot no longer runs every non-unique `CREATE INDEX` of the schema again (#739). When the store has the indexes it runs none, and otherwise `loadDeferredIndexes` creates them in one transaction. Each used to be a statement of its own, after which PGlite looks through every file of the store, before `createStore` resolved.
