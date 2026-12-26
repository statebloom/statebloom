---
'@statebloom/local-first': patch
---

A stale edit no longer overwrites another writer's change because an own write to the same entity was acknowledged (#508). An acknowledged write moved every queued or later edit with a lower `expectedRevision` up to the revision it produced, including one made before a foreign write, which then passed the server's revision check. An edit is now moved only when it was made against the revision the acknowledged write replaced, or follows from it through further own writes; any other keeps its `expectedRevision` and comes back as a conflict.
