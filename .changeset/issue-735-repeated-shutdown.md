---
'@statebloom/local-first': patch
---

A second `destroy()` on one store handle shares the shutdown of the first and resolves with it (#735). It
took 8 s before.
