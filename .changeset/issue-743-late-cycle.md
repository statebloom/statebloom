---
'@statebloom/view': patch
---

A cycle of computeds that forms after their first run now throws `ReactiveCycleError` at once. Before, it
ran the computeds hundreds of times until the stack was full. A computed that reads itself through
`.peek()` or `untrack()` throws the same error instead of a `RangeError`. (#743)
