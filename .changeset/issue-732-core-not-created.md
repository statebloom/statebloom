---
'@statebloom/local-first': patch
---

With `createMultiTabRuntime`, a `createCore` that throws, as `createStoreCore` does for a wrong
`offlineLimitMs`, now makes `createStore` reject at once with the boot error (#732). The tab gave no
sign before, until the boot deadline, and kept the store's lock, so no other tab could lead. It now
gives the lock up. The thrown error is on the worker's console.
