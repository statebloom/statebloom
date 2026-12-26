---
'@statebloom/local-first': patch
---

A sync batch that removes a row whose create the server had confirmed can be delivered again after the store failed to delete that create (#513). `createSyncBackSink` used to drop the create from memory first, so the second delivery succeeded without deleting it, and the row the server no longer had kept showing in SQL projections and came back at the next boot.
