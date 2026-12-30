---
'@statebloom/store': minor
'@statebloom/devtools': minor
---

**Breaking:** the replay request is removed (#279): `StoreHandle.replay`, the `replay` `StoreRequest`, the `replay` member of the `FullIntentLogSource` and `RedactedIntentLogSource` types, and the "Re-emit" buttons of the inspector and the time-travel panel. Migration: drop calls to `replay` and any `replay` case in a store core. To write a refused change again, `emit` a new intent with a new id.
