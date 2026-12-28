---
'@statebloom/local-first': patch
---

`createSyncBackSink` no longer keeps the id of every row a feed delivers after a `reset` (#789). A feed that never sends `snapshot-end` made the worker hold all of them for as long as it ran. It now holds only the ids of creates that were confirmed when the `reset` arrived.
