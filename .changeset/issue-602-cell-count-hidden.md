---
'@statebloom/view': patch
---

The development warning about too many rendered cells (SB408) waits until a grid has a width. A wide
grid that first renders while hidden renders every column until then, and is no longer reported for it.
