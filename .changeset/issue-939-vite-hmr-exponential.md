---
'@statebloom/vite-plugin': patch
---

The transform of `statebloom` reads each function of a component module once, so a module whose helper functions call each other no longer takes seconds per edit (#939).
