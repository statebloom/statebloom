---
'@statebloom/view': minor
---

`sb-popover` and `sb-context-menu` have `show()` and `close()`, so a popover can be closed after a
submit and a context menu opened from a button. `sb-context-menu`'s `show(point)` opens at viewport
coordinates, and `show()` at its trigger (#367).
