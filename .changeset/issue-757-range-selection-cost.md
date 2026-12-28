---
'@statebloom/view': patch
---

A range selected in a `createVirtualList` or `createTable` grid, for example with Shift + End, no longer
takes an entry in memory for each row that is not loaded (#757).
