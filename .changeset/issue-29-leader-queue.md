---
'@statebloom/local-first': patch
---

A request the store core rejects is reported to the page, and the next one runs (#29). Before, one rejection (an `emit` whose write could not be stored, for example) made the worker skip every later request without a signal, and `destroy()` never reached the core. Now the page receives an `error`, seen through `onWorkerError`, with fixed text and `context.failure` `'request'`, `context.request` the request's kind and, for an `emit`, `context.intentId`; a sync's `applyChanges` rejects. `StoreCore.handle` documents this.
