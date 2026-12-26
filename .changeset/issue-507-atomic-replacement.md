---
'@statebloom/local-first': minor
---

**Breaking:** replacing an unsent write no longer risks losing both versions (#507). `emit` marked the replaced write `superseded` and then stored the new one, so a crash in between, or a failed save on a store that stayed unwritable, left neither to send. `IntentPersistence.insert` now takes the ids of the replaced writes as an optional second argument, `superseded`, and stores the new intent and gives up the replaced ones in one atomic write; the coordinator no longer calls `update` with `'superseded'`, or with `'queued'` after a failed insert. `createPgliteIntentPersistence` does this in one statement. Migration: a hand-written `IntentPersistence` sets those rows' status to `superseded` in the transaction that inserts the intent, and changes nothing when it rejects.
