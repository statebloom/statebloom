---
'@statebloom/view': patch
---

In `createVirtualList`, `createTable` and their elements, a touch or pen tap no longer selects and opens
another row when live data moved the rows during the tap. With `rowId`, such a tap now does nothing, as
a mouse press already did (#723).
