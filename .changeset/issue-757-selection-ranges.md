---
'@statebloom/view': minor
---

**Breaking:** `onSelectionChange` of `createVirtualList` and `createTable`, and the `selection-change` event
(`SelectionChangeDetail`) of `<sb-virtual-list>` and `<sb-table>`, report the selected ranks that have no
loaded row as ranges. They are in the new last parameter or field `pending`, a list of `SelectedRange`
(`{ start, end }`, without `end`), and no longer in `ranks` and `rows`. `rows` holds only the selected rows of
the current window, so its type has no `null`. With `rowId`, `ranks[i]` is the rank of `ids[i]` and no longer
of `rows[i]`. Without `rowId`, a select-all is reported in the same way. A range over a million rows, such as
with Shift + End, now costs a listener or an element the rows that are loaded (#757). Migration: code that
counts `ranks.length` adds `end - start` of each range in `pending`; code that acts on the selection also takes
the rows of those ranges from its own data; code that paired `ranks` with `rows` pairs `ranks` with `ids`; code
that skipped a `null` in `rows` drops that check.
