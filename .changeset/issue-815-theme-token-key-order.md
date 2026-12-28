---
'@statebloom/ui': patch
---

`statebloom-theme` accepts a copy of a shipped dimension, duration or shadow token whose JSON keys are in
another order. It exited with 2 although the value was the same (#815).
