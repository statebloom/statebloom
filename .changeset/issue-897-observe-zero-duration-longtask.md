---
'@statebloom/observe': patch
---

`observeMainThread` no longer leaves a long task out of a trace whose latest-starting span inside
the task has zero duration, such as a `subscribe` event (#897).
