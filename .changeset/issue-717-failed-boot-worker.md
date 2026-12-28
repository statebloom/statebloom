---
'@statebloom/local-first': patch
---

A `createStore` that rejects, for an `error` of the worker or after `bootTimeoutMs`, now terminates its
worker (#717). The worker kept the store's lock before, so every retry in the same page failed again or
got a store that never synced. Pass a new worker to the retry; the application no longer has to
terminate the old one.
