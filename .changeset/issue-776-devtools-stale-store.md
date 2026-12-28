---
'@statebloom/devtools': patch
---

The inspector drops the intents, traces and subscriptions of a store as soon as the store source
returns another one or `null`. It kept showing them before, for example after sign-out (#776).
