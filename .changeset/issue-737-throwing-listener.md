---
'@statebloom/local-first': patch
---

A page listener that throws no longer stops the others (#737). Every `onLock`, `onRole`,
`subscribeSyncState`, `onWatchdogMiss` and `onWorkerError` listener is called, and `emit()` on a store
that has just locked returns a rejected promise instead of throwing. What a listener throws is logged
with `console.error`; for the last two it was discarded before.
