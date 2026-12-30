---
'@statebloom/devtools': minor
---

**Breaking:** `FullIntentLogSource` requires `stepCount()`, so the time-travel panel can count the
steps without building the log. A closed panel no longer subscribes to its source: it polls no
synced store and copies no history (#777). Migration: a source written by hand adds `stepCount()`;
`localStoreIntentLogSource` and `staticIntentLogSource` have it.
