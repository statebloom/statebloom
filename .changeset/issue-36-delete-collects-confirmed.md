---
'@statebloom/store': minor
---

A hard `delete` in the sync feed now collects the `confirmed` intents of the deleted entity, in memory and in the `statebloom_intents` table. Before, a create the server acknowledged and then deleted, or moved out of the synced scope, before the feed delivered its row stayed `confirmed` forever, and the overlay kept showing a row the server does not have. `queued` and `pending` intents of the entity are kept. A `reset` still collects nothing, since the snapshot after it may continue in later batches (#36).

**Breaking:** `createSyncBackSink` now hands hard deletes to `WritePathCoordinator.applySyncBatch` in batch order, as entries `{ entityId, deleted: true }` beside the row entries `{ entityId, value, revision }`. Migration: an object passed to `createSyncBackSink` or `createSyncBackSinks` in place of a coordinator handles entries that carry `deleted: true` and no `value` or `revision`.
