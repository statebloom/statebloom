---
'@statebloom/local-first': minor
---

**Breaking:** revoking access now also deletes quarantined writes, which stayed readable through `readQuarantinedIntents` until a `wipe()` or a takeover (#318). `revokeWorkspace` empties the intent quarantine in the transaction that deletes the workspace's intents; a teardown keeps it. `evictProject` deletes, in its transaction, the quarantined rows that name the project or one of its entities and the rows it cannot attribute to any project; a row attributable to another project stays. It also evicts, and returns, the entities that only a quarantined create ties to the project, so their logged writes, and those of the creates that depend on them, are not sent. Migration: to let the user export quarantined writes, read them with `readQuarantinedIntents` before issuing the eviction.

Revoking a workspace deletes from all its tables in one transaction, so a failure part-way no longer leaves some tables emptied and others not (#275). An interrupted eviction rolls back and is not resumed at boot: issue it again until it resolves.
