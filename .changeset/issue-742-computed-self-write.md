---
'@statebloom/view': patch
---

A computed that writes a signal it has read, under `untrack()` or through an effect its write wakes, now
runs again and returns the value for the written signal. Before, it returned the value from before the
write until some later write. One that never settles throws `ReactiveCycleError`. (#742)
