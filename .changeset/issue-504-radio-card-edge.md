---
'@statebloom/ui': patch
---

The chosen card of `radioCardClass()` has a 2px edge (its border plus an inset ring in
`--sb-accent-strong`) where the others have 1px, so it no longer differs from them mostly by colour in
`dark-high-contrast` (#504). Nothing moves or resizes. Forced colors look as before.
