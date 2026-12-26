---
'@statebloom/local-first': minor
---

New `upgradeSchema(engine, schema)` upgrades a store for an application that boots without `bootCoordinator`'s `schema` option (#514). It discards a stale schema, loads the new one and writes every row of the intent log back as it was, in one transaction. The steps documented before, `discardStaleSchema`, `loadSchema` and an `insert` of each of `preservedIntents`, lost the server's version of a conflict still to be resolved, so it came back as a plain refusal. Replace those three steps with one `upgradeSchema` call. `discardStaleSchema` is unchanged; its `preservedIntents` are for telling the user.
