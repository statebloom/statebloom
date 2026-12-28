---
'@statebloom/local-first': patch
---

A snapshot no longer removes an entity it contains when the page and the sync feed spell its UUID differently (#731). `createSyncBackSink` compared the ids of a `reset` … `snapshot-end` batch as text, so a create written with an upper-case UUID, or a feed that prints UUIDs in upper case, made the coordinator drop the row the snapshot had just delivered: `project` returned `undefined` until the row changed again, and an edit queued before the snapshot stopped showing once the server confirmed it.
