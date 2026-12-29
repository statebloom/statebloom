---
'@statebloom/ui': patch
---

`<sb-app-shell>` sets `aria-expanded="false"` on its menu button before the focus returns to it from
the closing panel, so a screen reader does not say "expanded" for a closed panel (#1038).
