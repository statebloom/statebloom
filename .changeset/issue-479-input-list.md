---
'@statebloom/ui': patch
---

`sb-input` no longer overwrites or removes a `list` attribute the application set on its field. The
workaround for AutoFill rebuilding a filled field (#467) set `list="none"` and removed it again, which
also removed an application's own `list` on a later render.
