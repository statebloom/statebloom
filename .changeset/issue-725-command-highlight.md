---
'@statebloom/view': patch
---

When the `items` of a command list change, the highlight stays on the item with the same `id` instead
of the same position, so Enter no longer runs a neighbouring command. When that item is gone, the
first row is highlighted (#725).
