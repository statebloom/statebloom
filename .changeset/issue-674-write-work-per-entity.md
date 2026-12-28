---
'@statebloom/local-first': patch
---

A large offline backlog no longer makes each write slower (#674). `emit` of the worker store looks at the writes of its own entity alone, however many others are unsent. `acknowledgeReject` and `clearConflict` of `createLocalStore` no longer search the step history. When the server accepts many retried writes in one flush, `subscribeSyncState` listeners no longer get the whole `retrying` list after each of them: while more than 16 are listed, they are told each time a 16th of those left were accepted, and when the flush ends.
