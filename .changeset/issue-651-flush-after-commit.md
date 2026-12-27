---
'@statebloom/local-first': patch
---

A resolved `engine.transaction()` is now in browser storage. PGlite does not write to storage after a
commit, so a tab closed right after `evictProject`, `revokeWorkspace`, `applyChanges` or a schema boot
resolved could boot without the change: revoked rows and unsent writes came back, and a confirmed
sync batch was missing. A transaction now rejects when that write to storage fails (#651).
