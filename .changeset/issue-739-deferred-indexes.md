---
'@statebloom/local-first': patch
---

A boot creates the non-unique indexes of the schema in one transaction, with `loadDeferredIndexes` (#739). Each used to be a statement of its own.
