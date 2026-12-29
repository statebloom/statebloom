---
'@statebloom/store': minor
---

`createLocalStore`'s handle gains `clearConflict(intentId)` and `adoptConflict(intentId)`. `clearConflict` dismisses a surfaced conflict and its rejected intent and leaves the base; `adoptConflict` first makes the conflict's `currentValue` at `currentRevision` the entity's base, then clears it. Both are no-ops for an id that is not a surfaced conflict. Before, an app on the in-memory store could show a conflict but not dismiss it or adopt the server's row without replacing the store. (#197)
