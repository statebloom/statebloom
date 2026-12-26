---
'@statebloom/view': patch
---

Closing `sb-popover` now marks its button collapsed before focus returns to it, so a screen reader no
longer says "expanded" after Escape (#506).
