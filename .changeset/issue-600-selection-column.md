---
'@statebloom/view': minor
---

A list or table can have a column of checkboxes, so that several rows can be selected by touch or
without a modifier key (#600). Set `selection-column` next to `multiselectable` on `<sb-table>` or
`<sb-virtual-list>`, and `rowLabel` to a function that names a row. `createTable` and
`createVirtualList` take `selectionColumn` and `rowLabel` as options. The selection then stays when the
cursor moves or a row opens, and the box in the header selects or clears every row of the result.
Without `rowLabel` a box is named by the number of its row, and a development build reports a missing
`rowLabel` or `multiselectable` (SB409).

The `grid` group of the message catalog has two new messages, `selectAll` and `selectRow`. A
translation typed with `MessageCatalog` needs both. `createVirtualList` now takes `messages`, and
`createTable` takes the messages of the `grid` group there too.
