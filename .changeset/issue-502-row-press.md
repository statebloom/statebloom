---
'@statebloom/view': patch
---

A mouse press on a `createVirtualList` or `createTable` row now selects it and fires `onSelect` and
`onActivate` on `pointerup` over the same row, so dragging off the row cancels the press (WCAG 2.5.2,
#502). Before, this happened on `pointerdown`. Touch, pen and keyboard behaviour is unchanged. A test that dispatches
only `pointerdown` on a row must dispatch `pointerup` too.
