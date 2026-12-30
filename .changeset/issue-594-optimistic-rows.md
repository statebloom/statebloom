---
'@statebloom/store': minor
---

A page can show a synced write in the frame it is made in, however busy the store worker is (#594).
`createOptimisticStore` takes the options of `createSyncedStore` and `optimistic`, a list of
`OptimisticProjection`s. Each names a projection, the table whose writes its rows take, the id a row
shows, and a function that applies a change to a row. The row changes before the next paint. The worker's
rows take over once they contain the write, and the row goes back when `emit` rejects or the server refuses
the write.

- Only rows already on the page change. A row that a write creates, moves or filters out does so when the
  worker answers, as before. The README says what the function may do, in "Show a write in the same frame".
- Spread the declaration into the worker's `ProjectionDefinition` as well: `createStoreCore` then refuses,
  with `ClientSchemaError`, a projection that would not be read again after a write to that table.
- `createSyncedStore` is unchanged, and a page that uses it loads none of this.
- A store core of your own has to name the writes a `delta` contains in `writes` for a page that uses
  `createOptimisticStore`.
