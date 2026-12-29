---
'@statebloom/store': minor
'@statebloom/boundaries': minor
'@statebloom/testing': minor
---

**Breaking:** every write says whether it creates or updates its row (#1024). `NewIntent`, `WireNewIntent` and `Intent` have a required field `op`, of the new type `IntentOp`: `'create'` or `'update'`. `createHttpIntentSubmitPort` sends a create as a POST and an update as a PATCH, and `optimisticEntity` shows a create as a row of its own. Before, the port knew a create by its audit label and the log by `expectedRevision` 0, and the two could disagree.

- `emit`, `createIntent` and `dispatch` refuse a create whose `expectedRevision` is not 0 and an update whose `expectedRevision` is below 1.
- `createAuditLabel` of `EntityMutationAdapter` is gone.
- `intents` has a column `op`, and `IntentUpdate` a field `op`, which an `IntentPersistence` of your own has to store.
- `createLocalStore`'s `update` works `op` out from `expectedRevision`, as it worked out a create before.
- The sample write of `expectStoreCore` needs `op`.

Migration: add `op: 'create'` where a write has `expectedRevision: 0` and `op: 'update'` to every other write, and delete `createAuditLabel` from your adapter.
