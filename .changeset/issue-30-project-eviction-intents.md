---
'@statebloom/store': minor
---

**Breaking:** evicting a project now evicts its writes too. `evictProject` (`@statebloom/store/internal`) runs in one transaction: it reads the project's entities (the keys of its rows, and its creates that have not synced yet, found by the project column or pivot key in their `change`), deletes the `statebloom_intents` rows for them, unsent writes included, then deletes the project's rows. It returns what it evicted, and the new `WritePathCoordinator.evict` drops that from the coordinator's log in memory, so none of their writes is sent, overlays or is listed by `listRejects`, and a submit on the wire for one of them has its answer dropped. A `direct` or `via-pivot` entry of `EvictProjectScopedTables` takes an optional `idColumn`, its rows' entity key (default `'id'`). Before, a revoked project's queued writes stayed in the store, kept being sent, and its unsynced creates still showed as rows. An edit of an entity that has neither a row nor a create left in the log names no project and is not evicted (#30).

Migration: the store `evictProject` runs on needs the `statebloom_intents` table, as every store does; in a store core, handle `evict-project` with `await coordinator.evict(await evictProject(engine, req.scope.projectId, tables))`, and set `idColumn` on an entry whose key column is not `id`.
