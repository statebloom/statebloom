---
'@statebloom/store': minor
---

New `createBaseTableSink(engine, entries)` and `BaseTableSinkEntry`: a `SyncSink` that writes the sync feed's rows into the tables an overlay reads as its base. Given each table with its id column, revision column and value columns, it writes an upsert only when the incoming revision is not lower than the stored one, applies `delete` and `reset`, and writes each batch in one transaction, with quoted identifiers and bound values. It refuses a batch with an upsert whose revision is not a number of 1 or more, and a batch for a table it was not given. Pass it as the base sink of `createSyncBackSink` or `createSyncBackSinks`: the coordinator already ignored a row older than the one it held, but a hand-written sink could let a late or replayed row regress the table, and one that skipped `delete` and `reset` kept rows the server had removed while the coordinator dropped them (#31).
