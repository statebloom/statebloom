---
'@statebloom/local-first': patch
---

An ack that arrives while a newer edit is still being stored no longer leads to a conflict with the user's own write (#788). When that edit replaced a queued write and was then not stored, since the tab closed or the store refused it, the replaced write came back at the revision from before the ack, and the server answered it with a conflict although nobody else had written. It now comes back at the revision the ack reported.
