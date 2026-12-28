---
'@statebloom/view': patch
---

A range selected in a `createVirtualList` or `createTable` grid, for example with Shift + End, no longer
takes an entry in memory for each row that is not loaded. `onSelectionChange` and `selectedRanks` report
the same as before (#757).
