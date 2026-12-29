---
'@statebloom/local-first': minor
---

Revoking a workspace deletes from all its tables in one transaction, so a failure part-way no longer leaves some tables emptied and others not (#275).
