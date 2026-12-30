---
'@statebloom/store': minor
'@statebloom/boundaries': minor
'@statebloom/testing': minor
---

**Breaking:** every write says whether it creates, updates or deletes its row (#1024). `NewIntent`, `WireNewIntent` and `Intent` have a required field `op`, of the new type `IntentOp`: `'create'`, `'update'` or `'delete'`. `createHttpIntentSubmitPort` sends a create as a POST, an update as a PATCH and a delete as a DELETE, and `optimisticEntity` shows a create as a row of its own. Before, the port knew a create by its audit label and the log by `expectedRevision` 0, and the two could disagree.

A delete is new. It takes `change: {}`, hides its row at once and brings it back when the server refuses it or answers with a conflict. The README says under "Deleting a row" how it behaves and what the server answers.

- `emit`, `createIntent` and `dispatch` refuse a create whose `expectedRevision` is not 0, an update or a delete whose `expectedRevision` is below 1, a delete with a `change`, and any write to a row that a delete still hides.
- `IntentConflict`, `ConflictResolution`, `IntentReject`, `SurfacedReject` and `IntentRetrying` have a field `op`, so that a delete can be made again.
- The `method` a `MutationSender` gets can be `'DELETE'`, sent to the adapter's `updatePath`.
- `createLocalStore` stores each write with a `createdAt` above that of every write before it, also of settled ones.
- `createAuditLabel` of `EntityMutationAdapter` is gone.
- `statebloom_intents` has a column `op`, and `IntentUpdate` a field `op`, which an `IntentPersistence` of your own has to store.
- `createLocalStore`'s `update` works `op` out from `expectedRevision`, as it worked out a create before.
- The sample write of `expectStoreCore` needs `op`.

Migration: add `op: 'create'` where a write has `expectedRevision: 0` and `op: 'update'` to every other write, and delete `createAuditLabel` from your adapter. Once you emit deletes, have `reapply` and `keepMine` pass the `op` of the entry they get.
