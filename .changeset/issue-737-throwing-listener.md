---
'@statebloom/local-first': patch
---

A page listener that throws no longer stops the others (#737). Every
`subscribeSyncState`, `onWatchdogMiss` and `onWorkerError` listener is called. What a listener throws is logged
with `console.error`; for the last two it was discarded before.
