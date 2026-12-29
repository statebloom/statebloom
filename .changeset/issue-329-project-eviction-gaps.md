---
'@statebloom/local-first': patch
---

`evictProject` (`@statebloom/local-first/internal`) no longer leaves two kinds of a revoked project's data behind (#329). It deletes a synced row that depends on a pivot with no row in the store (a comment that arrived before its task) when an unsynced create of the pivot puts it in the project. It also matches a UUID however the eviction, a project column or a logged write spells it: in upper case, without hyphens or in braces.

It now keeps a logged create that depends on a pivot whose synced row is in another project, even if the pivot was created in the evicted one.
