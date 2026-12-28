---
'@statebloom/local-first': patch
---

`resolveConflict` and `listConflicts` no longer list an array or object field as different when both sides hold the same values (#790). Arrays are compared element by element and objects key by key, whatever the order of the keys.
