---
'@statebloom/local-first': minor
---

`createSyncBackSink` and `createSyncBackSinks` take `seededIds`, the ids of the table's rows in the `base` a coordinator was created with (#516). A `reset` of one table used to keep the seeded rows its new snapshot omitted when the coordinator served several tables, so a deleted row kept showing and a re-created one could stay hidden behind the old revision.

**Migration:** if one coordinator serves several overlaid tables and is created with `base` rows, pass each sink the ids of its own rows. Until you do, a `reset` rejects before it writes anything, unless the feed has already delivered every seeded row. A coordinator that serves one table, or has no `base`, needs no change.
