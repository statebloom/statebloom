---
'@statebloom/view': patch
---

In `createVirtualList` and `createTable`, the keyboard passes over a column hidden with CSS
(`display: none` or `visibility: hidden`): Arrow Left/Right and Home/End, in the rows and in the header
row, go only to cells that are shown. Enter, F2 and `beginEdit` no longer open an editor in a hidden
cell, which left the grid without a working key. When the column that has focus becomes hidden, for
example because the window got narrower, focus moves to the nearest shown column, and an open editor
commits its value (#424).
