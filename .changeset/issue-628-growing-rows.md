---
'@statebloom/view': minor
---

The rows of a list or table can grow with their text (#628). With `rowHeight: 'auto'`, or `row-height="auto"`
on `<sb-table>` and `<sb-virtual-list>`, the text of cells and headers wraps and each row is as high as its
content, so a user can read what a fixed row cuts with an ellipsis. Switch it on once, before the first such
grid is created:

```js
import { enableGrowingRows } from '@statebloom/view/growing-rows';

enableGrowingRows();
```

The code is in an entry of its own, so other pages do not load it. It needs a `rowId` and at most 1,000,000
rows. Rows are measured as they come into view, which costs a layout, and 8 bytes per row of the result. The
rows in view stay in place meanwhile. If something is missing, the rows are `calc(1lh + 0.75rem)` high and
development builds say why (SB411). Before, `auto` was reported as no length (SB410).
