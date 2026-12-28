---
'@statebloom/view': patch
---

An effect that writes a source of a computed it has read runs again for that write, also when the same run
reads or peeks the computed after the write. Before, it missed the new value.
