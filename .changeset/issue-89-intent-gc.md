---
'@statebloom/store': patch
---

The write-path coordinator now deletes `superseded` and `abandoned` intents by itself, from memory and from the `statebloom_intents` table, at the end of every `flush` and `applySyncBatch`. Before, they were collected only when the application called `gc()`, which nothing in the package did, so every write replaced while offline or behind a write in flight stayed in the log for good and every later emit and flush scanned it. A queued or in-flight write, one that was sent and not answered, and a listed conflict or reject are never collected. `gc()` still works and no longer needs to be called (#89).
