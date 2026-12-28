---
'@statebloom/testing': minor
---

`expectStoreCore` also checks that a store core names, in the `writes` of a `delta`, the write its window
contains (#594). `createOptimisticStore` goes on applying a write until that event. If your own core fails
the check, send each open subscription that reads the write a `delta` with `writes: [intentId]` once its
query has run, without a `delta` field when the window stayed the same.
