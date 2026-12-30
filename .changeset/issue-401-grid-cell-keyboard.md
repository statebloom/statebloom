---
'@statebloom/view': minor
---

**Breaking:** in `createVirtualList` and `createTable`, Arrow Left/Right move over every cell of the
row, not only the columns with `edit`, and are swapped in a right-to-left page (as they now are between
the sortable headers of `createTable`). On a cell, Home/End move to the first or last cell of the row.
Ctrl/Cmd + Home/End, which the grid left to the browser, move to the first or last row, or cell of the
grid, and leave the selection as it is. Selection is still by row.

A button, link or field that `Column.cell` renders is no longer a Tab stop, so the grid is one Tab
stop. The grid sets `tabindex="-1"` on it until focus is in its cell. Enter or F2 on the cell goes to
its first control, Tab moves through that cell and then out of the grid, and Escape or F2 returns to
the grid. A focused control stays with its row: when the row scrolls out, moves or is removed, focus
goes back to the grid instead of staying on an element that now shows another row (#401).

Migration: style `[data-active-cell]`, which now appears in every grid, and update any keyboard help
or test that tabs to a control in a row. A control rendered with `tabindex="-1"` cannot be entered:
drop the attribute to make it reachable.
