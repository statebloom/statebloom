---
'@statebloom/store': minor
---

`EntityOverlayDescriptor` takes `sharedLog: true`, for an `statebloom_intents` log that holds the writes of several overlaid tables (#515). Without it, a row created in one table also shows in the `optimisticEntity` projection of every other table until it syncs, and the query fails when the other table gives a field a type the value does not have. With it a projection shows only the creates labelled with its `createAuditLabel`. If your tables share one log, set it on each descriptor and give every create of an entity that one label. A log that serves one table needs no change.
