---
'@statebloom/view': patch
---

A `createVirtualList` or `createTable` grid without `multiselectable` and without a `keymap` now leaves
Space, Escape, Ctrl/Cmd + A, Ctrl/Cmd + Space, Ctrl/Cmd + Arrow and Shift + a move key to the browser, as
documented. Before, these keys selected several rows in it (#862).
