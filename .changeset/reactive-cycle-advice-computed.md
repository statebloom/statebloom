---
'@statebloom/view': patch
---

The SB205 (reactive cycle) advice now says that `.peek()` and `untrack()` do not let a `computed()`
read itself.
