---
'@statebloom/local-first': patch
---

`readSchemaVersion` resolves `null` for a store that was never booted, as its type says (#793). It rejected, because the table that holds the version did not exist, and inside a transaction that failure ended the transaction.
