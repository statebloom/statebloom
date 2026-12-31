---
'@statebloom/store': minor
---

A sync feed can now mark the end of the snapshot a `reset` starts with a `{ op: 'snapshot-end' }` row change, sent after the snapshot's last row, in the same batch or a later one. At the marker, `createSyncBackSink` collects, in memory and in the `statebloom_intents` table, the `confirmed` intents of each entity whose create was confirmed before the `reset` arrived and that the snapshot did not deliver, so an acknowledged create the server no longer has stops showing. A create confirmed while the snapshot arrives is kept. A feed that never sends the marker collects nothing at a `reset`, as before; a second `reset` before the marker restarts the record. `SyncBackSinkOptions` and `SyncBackSinkEntry` take `createAuditLabel`, needed when one coordinator serves several overlaid tables. A `delete` that arrives while the entity's create is still unanswered is now remembered, so the create is collected once the server confirms it. (#149).

**Breaking:** `RowChange` has a new member, `{ op: 'snapshot-end' }`. Migration: a `switch` or `if` over `change.op` in a custom `SyncSink` or feed adapter handles `'snapshot-end'`; a sink that writes a table treats it as a no-op, as `createBaseTableSink` does.
