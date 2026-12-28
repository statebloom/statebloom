---
'@statebloom/local-first': patch
---

`WritePathCoordinator.evict` matches a UUID in any spelling Postgres reads (upper case, without hyphens, in braces), so a write emitted with an upper-case id no longer survives the revocation of its project in memory and is no longer sent (#344). `evictProject` (`@statebloom/local-first/internal`) keeps the logged writes of an entity with a UUID whose synced row is in another project, even if its create, still in the log, names the evicted one.
