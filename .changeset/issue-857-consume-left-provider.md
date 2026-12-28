---
'@statebloom/view': patch
---

A `consume()` signal reads `undefined` after its element moves to a place where no provider answers.
Before, it kept the last value of the provider the element had left. (#857)
