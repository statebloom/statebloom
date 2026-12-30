---
'@statebloom/ui': patch
---

After Escape in the panel of `<sb-app-shell>`, the menu button is marked collapsed two frames before
the focus returns to it, so NVDA does not say "expanded" for a closed panel (#1038).
