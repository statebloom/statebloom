---
'@statebloom/view': patch
---

Holding Enter or Space on the trigger of `sb-menu`, `sb-context-menu` or `sb-menubar` opens the menu and
no longer runs its first item, and holding it on an item runs the item once. Holding Enter in `sb-command`
fires `item-activate` once, not on every repeat (#865).
