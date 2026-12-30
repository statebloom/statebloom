---
'@statebloom/store': minor
---

**Breaking:** the server's answer to a write is stored before it takes effect (#510, #511). The coordinator used to apply it in memory first. If the store then failed, `flush` rejected but the write was already settled in memory and still `pending` in `statebloom_intents`, and no later flush looked at it. Now the answer, the revisions it rebases and the edits a refused create takes down are one atomic write; until it lands the write stays `pending`, and if it fails nothing is announced and the next flush sends the write again by its id. `IntentPersistence.update` has a new optional last argument, `refused`, with the ids of those edits, and `applyServerResult` an optional `isInsert`. Migration: a hand-written `IntentPersistence` sets the rows in `refused` to `rejected` in the same transaction as the update, and changes nothing when it rejects.
