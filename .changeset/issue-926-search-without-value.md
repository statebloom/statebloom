---
'@statebloom/view': patch
---

`applyTableQuery` ignores a search when no column can be searched, because none is `searchable` or none of those has
a `value`. Before, any search term removed every row.
