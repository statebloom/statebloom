---
'@statebloom/view': patch
---

In `sb-menu`, `sb-context-menu` and `sb-menubar`, pressing a separator, a label or padding in a popup
keeps focus on the current item, so the keys still work (#377).
