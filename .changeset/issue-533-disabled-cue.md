---
'@statebloom/view': patch
'@statebloom/ui': patch
---

A disabled `<sb-radio>` with `radioCardClass()` has a dashed border, and a disabled row of `<sb-command>` is struck
through, in every theme (#533). Before, only fainter text set them apart, unless colors were forced.
