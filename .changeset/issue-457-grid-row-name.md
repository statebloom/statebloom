---
'@statebloom/view': patch
---

VoiceOver reads the content of a row when the arrow keys move through a `createVirtualList` or
`createTable` grid, and the cell that focus returns to after Escape. The row that has focus names itself
with `aria-labelledby`, unless `rowAttrs` gives it one (#457).
