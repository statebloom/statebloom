---
'@statebloom/view': patch
---

A delta that moves rows in a `createVirtualList` or `createTable` grid with `rowId` costs less in a large
window. The list reads the ids it needs and no longer indexes and sorts the whole window several times over
(#724).
