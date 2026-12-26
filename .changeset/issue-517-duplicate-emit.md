---
'@statebloom/local-first': patch
---

A second `emit` of an intent id on the write-path coordinator, made while the first is still being stored, now settles as the first does (#517). It used to resolve at once, before anything was stored and even when the write then failed. An `emit` of an id that is already stored is still a no-op.
