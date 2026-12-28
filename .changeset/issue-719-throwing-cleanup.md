---
'@statebloom/view': patch
---

A cleanup that throws no longer keeps the other cleanups of its effect or computed from running. Before,
an `effect()` created inside that scope was never disposed and ran on every later write, and a later
`onCleanup()` was lost. The error still reaches the caller, and several errors arrive as one
`AggregateError`. (#719)
