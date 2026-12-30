---
'@statebloom/view': patch
---

The contract says that `template()` must be free of side effects and that how often it runs is not promised
(#1021). Nothing is renamed, and behavior is unchanged.
