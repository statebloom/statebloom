---
'@statebloom/view': patch
---

`applyTableQuery` sorts a column that has both numbers and text in one order, whatever order the rows come in:
numbers first, then text. Before, the text `"5"` could end up before or after 9 and 10 (#801).
