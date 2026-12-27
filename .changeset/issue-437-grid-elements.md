---
'@statebloom/view': minor
---

`<sb-virtual-list>` and `<sb-table>` are the virtual list and the table as custom elements, for plain DOM and frameworks that do not render lit templates (#437). Register them with `defineVirtualList()` and `defineTable()`. Text and numbers are attributes (`caption`, `row-height`, `multiselectable`), and rows, columns, sort, filters and selection are properties. The cursor, selection, scroll position and focus stay with their rows when the rows change. The events are `row-activate`, `cursor-change`, `selection-change`, `edit-commit`, `window-change`, `row-preview` and, on the table, `sort-change`. `virtualList()` and `table()` are the typed functions for lit templates.

`createVirtualList()` and `createTable()` gain `setSelection()` and `snapshot()` on the list handle, a `restore` option that takes a snapshot, and cells that return a DOM node.
