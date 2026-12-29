---
'@statebloom/local-first': minor
'@statebloom/devtools': minor
---

Each write is stored before anything reports it (#588). A sync batch and the deletion of the writes it
confirms are now one transaction over `createBaseTableSink`, so a batch that failed can be delivered
again.

**An entity is its table and its id.** With ids that are unique only per table, a write to task 7 could
replace an unsent write to note 7 in the coordinator, and a row or a delete of one could drop the other.

**Breaking,** for code that builds on the coordinator or the intent machine:

- `IntentPersistence` has one method, `write(changes, tx?)`, in place of `insert`, `update` and `remove`.
  It takes a list of `IntentChange`, all stored or none. Migration: apply the list in one transaction,
  or in `tx` when it is given.
- `WritePathCoordinator.project` and `applySync`, and `project`, `projectionAtStep`, `syncBase` and
  `hasConflict` take the table before the entity id. The entries of `applySyncBatch` have an
  `entityTable`. Migration: pass the `entityTable` of your writes.
- `createLog` and the `base` option of `bootCoordinator` take rows by table, then by id. Migration:
  `base: { [id]: row }` becomes `base: { notes: { [id]: row } }`. `createLocalStore` takes `base` as
  before; its `project` and `projectionAt` take a table as an optional last argument.
- `IntentLog.base` is keyed by the new `rowKey(table, id)`, and each row has its `entityId` and
  `entityTable`. Migration: `log.base.get(id)` becomes `log.base.get(rowKey('notes', id))`.
- `seededIds` of `SyncBackSinkOptions` and `SyncBackSinkEntry` is gone, because a base row knows its
  table. Migration: delete it.
- A base sink of your own that has no `applyChangesWith` works as before, in two steps. Migration: to
  store a batch whole, implement `TransactionalSyncSink`.
- `@statebloom/devtools`: `entityIdsInLog` is now `entitiesInLog` and returns a `LogEntity`
  (`{ entityId, entityTable }`) for each entity.
