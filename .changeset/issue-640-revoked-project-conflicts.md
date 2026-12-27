---
'@statebloom/local-first': minor
---

**Breaking:** `evictProject` now also deletes the conflicts whose server row is in the revoked
project. They stayed readable through `listConflicts()`, and came back at the next boot, when the feed
had already deleted the local row or when it still named another project (#640). A conflict that
cannot be attributed to any project is deleted too, as the quarantine purge does. A row in another
project keeps its other writes.

- `evictProject` resolves with an `EvictedWrites` (`entities`, `intents` and `namesProject`) and no
  longer with an array of entities.
- The coordinator's `evictEntities` is now `evict` and takes that result.
- A write that was on the wire during the revocation, answered with a row of the project, is listed
  by `listRejects()` as refused. The row is not stored.

Migration: replace `coordinator.evictEntities(await evictProject(engine, projectId, tables))` with
`coordinator.evict(await evictProject(engine, projectId, tables))`. Stop the project's sync feed before
you evict it: a batch applied later writes its rows again.
