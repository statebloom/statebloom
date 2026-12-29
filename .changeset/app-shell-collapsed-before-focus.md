---
'@statebloom/ui': patch
---

`<sb-app-shell>` returns the focus from its closing panel to the menu button only once the panel is
closed and the button has `aria-expanded="false"`, so a screen reader does not say "expanded" for a
closed panel (#1038).
