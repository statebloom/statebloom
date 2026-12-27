---
'@statebloom/view': patch
---

A `click` with no pointer press behind it (`detail` 0), from `row.click()` or assistive technology,
now works on a `createVirtualList` or `createTable` row as a tap does: it selects and activates the
row, and a second one on an active editable cell edits it. A click on a control in a cell is still
left to that control (#552).
