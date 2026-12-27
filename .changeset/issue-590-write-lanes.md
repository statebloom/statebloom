---
'@statebloom/local-first': minor
'@statebloom/testing': minor
---

A click no longer waits for a sync (#590). Writes, dismissals, subscriptions, windows and reads go ahead
of `applyChanges` and `flush`, and a batch is stored in transactions of at most 2,000 rows
(`SYNC_CHUNK_ROWS`), so a write is stored after one of them at most. While the page keeps asking, one
transaction of a waiting batch runs after every 32 requests. A `flush` still waits for the writes made
before it, and nothing passes a `setAuth`, a revocation or a `wipe()`.

- `applyChanges` resolves after the last transaction. A snapshot replaces the old rows in one
  transaction, however large it is: a store stopped before that boots with the old rows, complete. A
  larger batch without a `reset` shows part by part.
- When a revocation comes between two parts of a batch, the rest of the batch is not stored and
  `applyChanges` rejects.
- A `subscribe` whose `unsubscribe` arrives before it has run is dropped.
- `createBaseTableSink`, `createSyncBackSink` and `createSyncBackSinks` give a `ChunkedSyncSink`, whose
  `applyChanges` takes a function to await between two transactions.

**Breaking:**

- A query made after an `applyChanges` that was not awaited can run before the batch. Migration: await
  `applyChanges`.
- A batch of more than 2,000 rows without a `reset` that fails halfway keeps the transactions it has
  stored. Migration: deliver the same batch again, as after any rejection.
- The library has one more table of its own, `statebloom_staged_rows`, which exists while a large
  snapshot is applied. A schema that declares it is refused with `ClientSchemaError`. Migration: rename
  your table.
- For a store core of your own: `createMultiTabRuntime` may call `handle` for a request of the page while
  a `sync` or a `flush` has not resolved, and no longer in the order of arrival across the two. Migration:
  put the `requestId` on every answer, and pass the new second argument of `handle` on to
  `applyChanges`. A core that cannot handle two requests at once queues them itself. `expectStoreCore`
  checks a write made during a sync.
