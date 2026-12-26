---
'@statebloom/local-first': patch
---

`applySyncBatch` on a write-path coordinator refuses a batch with an invalid `revision` whole. The
rows and deletes before the invalid one could stay applied after the call rejected (#528).
