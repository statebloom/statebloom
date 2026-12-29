---
'@statebloom/store': patch
---

A `reset` of one overlaid table no longer empties the in-memory synced base of the other tables that share its coordinator: `createSyncBackSink` drops only the rows it synced itself when its coordinator serves more than one table. (#187)
