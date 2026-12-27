---
'@statebloom/observe': minor
'@statebloom/local-first': patch
---

`redact` now tags numbers and bigints by default, so a phone or account number no longer reaches a trace or an inspection snapshot. A number stays only when it is a direct member of the params, is named `changes`, `count`, `deltas`, `end`, `limit`, `offset` or `start`, and is an integer from 0 to 10,000,000. The main-thread durations from `observeMainThread` stay readable.

An object key that is not a plain identifier, such as an email or a phone number, now becomes `‹key 1›`, `‹key 2›` and so on. A plain identifier starts with a letter, `_` or `$`, holds only letters, digits, `_`, `$` and `-`, and has at most 64 characters. A typed array becomes `‹bin›`.

If you read another numeric param in the inspector, rename it to one of the names above. `redact(value, { numbers: 'keep' })` keeps every number; use it only for values that are not user data.
