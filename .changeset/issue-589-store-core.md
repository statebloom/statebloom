---
'@statebloom/local-first': minor
'@statebloom/testing': minor
---

A store worker no longer needs a store core of the application's own (#589). `createStoreCore`, from
`@statebloom/local-first/internal`, builds one from the schema, one map of its tables, the projections
and a function that makes the submit port. Pass the result to `createMultiTabRuntime` as `createCore`. It
answers every request, runs the query of an open subscription again when a write, an answer of the
server, a delayed retry, a sync or an eviction changed a table the projection lists in `tables`, and
derives what a sync writes and a revocation deletes from the one map. The README has a complete worker,
in "A store worker".

- `ProjectionDefinition.query` gets the window of `setWindow` as an optional third argument, a
  `ProjectionWindow`.
- A core of your own still works. `expectStoreCore`, new in `@statebloom/testing`, checks it against the
  rules of `StoreCore.handle`.
- `StoreTraceOptions` is also the `trace` option of `createStoreCore`.
- A row with an integer id now confirms the write to it. `createSyncBackSink` skipped such rows with a
  warning, so the confirmed write was never collected from the log.

**Breaking,** for a store core of your own and for a worker or a page that speaks the protocol itself:

- `createStore` puts a `requestId` on every request but `ping`, and every event that answers a request
  has to carry it. Migration: add `requestId: req.requestId`, when the request has one, to the `ready`,
  `inspection`, `emitted` and `closed` you emit, to the first `delta` of a `subscribe` and to the first
  `syncState`, which `createSyncStateFeed` does. Answer every request that has no event of its own with
  `{ kind: 'answered', requestId }`.
- A `sync` is named by its `requestId`, and so is `synced`. `syncId` is gone. Migration: rename it.
- The `error` for a rejected request has the `requestId` beside `context`, no longer in it.
- `delta` is optional on a `delta` event, which may instead name in `writes` the writes its window
  already shows. Migration: ignore such an event if you read the events yourself.
- A `wipe` names the user who signs out in `userId`. Migration: reject it when it is not the user you
  booted for.

**Breaking:** `createDispatchingSubmitPort` routes a write by its `entityTable`, no longer by its audit
label. Migration: key the second argument by table, `{ comments: port }` in place of
`{ 'comment.create': port, 'comment.edit': port }`.
