---
'@statebloom/view': patch
---

A list or table header that would take more than half of the grid's height no longer stays in view: it scrolls away
with the first rows (#671). In a low grid with labels that wrap, or at 200% text size, the sticky header could
cover every row. A header that fits stays in view as before, and Arrow Up from the first row brings one that can be
operated back.
