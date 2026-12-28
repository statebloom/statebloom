---
'@statebloom/view': patch
---

Scrolling an open cell editor of `createVirtualList` or `createTable` out of the rendered rows now commits its
value once in every browser. Before, browsers that fire no `blur` for a removed element dropped it. When a
delta takes the row of the editor away, the editor closes and commits nothing, also in Chromium (#755).
