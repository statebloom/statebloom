---
'@statebloom/store': patch
---

`createSyncedStore` and `createOptimisticStore` now reject at once when the worker's script fails to load or
throws while it loads (#738). They waited for `bootTimeoutMs` before, 60 s by default, and reported a
timeout. The `cause` of the error is the worker's `error` event. `WorkerLike` has a new optional
`onerror`, which `createSyncedStore` sets until the store is ready, as it sets `onmessage`. Listen with
`addEventListener('error', …)` for a handler of your own.
