---
'@statebloom/local-first': patch
---

`destroy()` and `wipe()` on one store handle now share one shutdown of the worker (#735). `destroy()`
after `wipe()`, or a second `destroy()`, resolves at once instead of after 8 s. `destroy()` during
`wipe()` no longer makes a wipe that worked reject after 30 s. `wipe()` after `destroy()` rejects at once
and deletes nothing.
