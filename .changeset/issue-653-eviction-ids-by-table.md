---
'@statebloom/local-first': minor
---

`evictProject` compares an id only with the ids of the table it refers to. With integer ids, revoking
a project also deleted the writes, conflicts and quarantined writes of another project whose id
equalled an id of the revoked one: revoking project 7, which has task 8, took the conflicts of
project 8 along. Its synced rows stayed. Ids that are UUIDs are evicted as before. This replaces the rule that a non-UUID entity went
with an equal id of another table, and an entity with a synced row in another project now keeps its
writes whatever its ids are.

**Breaking:** in `EvictedWrites`, which `evictProject` returns and the coordinator's `evict` takes,
`entities` holds an `EvictedEntity` (`{ table, id }`) for each entity, and `namesProject` takes the
table of the write as its second argument. A host that passes the result on needs no change.
