---
'@statebloom/view': minor
---

A list or table whose columns are together wider than it now renders only the cells in view and two more on
each side (#602). With 200 columns of 120 px in a grid of 600 px a row has about ten cells where it had 200.
The header, the active cell, a cell with focus or an open editor, and the checkbox column are always
rendered. A grid whose columns fit, and one with `rowHeight: 'auto'`, render every column as before.

If your code or tests find a cell by its place in the row, such as `row.children[3]` or `:nth-child(4)`, find
it by `aria-colindex` or by the class with the column's key. A cell out of view is not in the page.

A row is named by the text of its rendered cells, so in such a grid a screen reader no longer gets the
columns out of view with the row. Return an `aria-label` from `rowAttrs` to name each row yourself.

The warning about too many cells (SB408) counts the cells that are rendered.
