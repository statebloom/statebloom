---
'@statebloom/view': minor
---

`<sb-virtual-list>` and `<sb-table>` are the virtual list and the table as custom elements, for plain DOM and frameworks that do not render lit templates (#437). Register them with `defineVirtualList()` and `defineTable()` and set `configuration`: rows, columns, sort, filters and selection change by setting a new one, and the cursor, selection, scroll position and focus stay with their rows. Each callback has an event: `row-activate`, `cursor-change`, `selection-change`, `edit-commit`, `window-change`, `row-preview` and, on the table, `sort-change`.

`createVirtualList()` and `createTable()` keep working as before and gain `setSelection()` and `snapshot()` on the list handle, a `restore` option that takes a snapshot, and cells that return a DOM node.
