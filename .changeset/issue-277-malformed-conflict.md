---
'@statebloom/store': patch
---

`listConflicts` no longer throws when one conflict has no server row (#277). `toServerResult` now rejects a 409 whose `currentValue` is not an object, and a conflict already stored without one lists with `current` `undefined`. `createLocalStore`'s `adoptConflict` likewise clears such a conflict without changing the base.
