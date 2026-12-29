---
'@statebloom/local-first': patch
---

A `createStore` that rejects, for an `error` of the worker or after `bootTimeoutMs`, now terminates its
worker (#717). Pass a new worker to the retry; the application no longer has to
terminate the old one.
