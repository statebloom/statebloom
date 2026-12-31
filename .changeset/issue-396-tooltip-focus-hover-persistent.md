---
'@statebloom/view': patch
---

`sb-tooltip` now stays open while its trigger has focus or the pointer is over the trigger or the
content (WCAG 1.4.13). The pointer passing over a focused trigger no longer closes it, and neither
does a blur while the tooltip is hovered. A trigger that a click focused therefore keeps its tooltip
until focus moves on or Escape is pressed (#396).
