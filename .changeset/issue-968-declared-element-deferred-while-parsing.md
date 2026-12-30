---
'@statebloom/view': patch
---

A `declaredElement()` element that gains `defer-hydration` while it waits for the HTML parser to reach
its end tag stays inactive until the attribute is removed.
