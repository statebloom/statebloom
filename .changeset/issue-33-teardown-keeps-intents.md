---
'@statebloom/local-first': minor
---

**Breaking:** a `teardown` eviction no longer deletes unsent writes. For `reason` `'teardown'` (a workspace switch, an app dispose, and the default of `StoreHandle.evict`) `WritePathCoordinator.evictWorkspace` stops serving the workspace in memory and keeps every durable `intents` row, so the next boot of the workspace sends the writes it had not sent; whether the synced tables are deleted stays the store core's choice. For `'revoked'`, `revokeWorkspace` deletes the workspace's intents, unsent writes included, and runs after any emit whose write was still being stored. `wipe()` still deletes everything. Before, every eviction deleted the intent log, so leaving a workspace offline as its last tab lost the edits made there (#33).

Migration: in a store core, handle an `evict` request by its reason: `revokeWorkspace` (`@statebloom/local-first/internal`) for `'revoked'`, else `coordinator.evictWorkspace(req.scope.workspaceId)`; on a teardown keep the synced rows or delete them as before.
