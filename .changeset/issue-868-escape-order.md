---
'@statebloom/view': patch
---

When several popovers, tooltips or menus are open, Escape closes only the one that opened last. It closed
an outer `sb-popover` before the popover or the hovered `sb-tooltip` in it (#868).
