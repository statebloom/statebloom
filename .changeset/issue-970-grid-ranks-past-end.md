---
'@statebloom/view': patch
---

Without `rowId`, a row selected in a `createVirtualList` or `createTable` grid leaves the selection when the
result gets too short to have it, and `onSelectionChange` says so. Before, `selectedRanks` went on naming ranks
past the end, and a bulk action could act on rows that were gone or on others that came later.
