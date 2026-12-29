---
'@statebloom/local-first': minor
---

**Breaking:** `coordinator.emit` (and so `StoreHandle.emit`) rejects a `change` JSON cannot round-trip, such as one holding `NaN`, `Infinity`, a `Date`, `Map`, `Set` or class instance, which the server would receive as something else (#276). Keys holding `undefined` are dropped and `-0` becomes `0`. Migration: convert such values before emitting, for example a `Date` with `toISOString()`.
