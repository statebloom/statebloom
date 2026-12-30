---
'@statebloom/view': minor
---

`sb-menu` and `sb-context-menu` support submenus, as `sb-menubar` does: an item owns the
`data-menu-content` element (`data-context-menu-content` in a context menu) that immediately follows
it, to any depth. In both elements, an item's level is now the nearest popup around it, so the items
of another popup nested inside are no longer part of the menu (#368, #377).
