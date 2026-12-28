---
'@statebloom/vite-hmr': patch
---

The transform of `statebloomDefineViewHmr` reads each function of a component module once, so a module whose helper functions call each other no longer takes seconds per edit (#939).
