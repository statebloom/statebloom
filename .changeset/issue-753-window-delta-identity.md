---
'@statebloom/view': patch
---

In `createVirtualList` and `createTable` with `rowId`, the cursor and an open cell editor now follow their
rows when a `window` delta moves rows, as they did for `patch` and `reset`. Before, the editor could
commit its value to another row (#753).
