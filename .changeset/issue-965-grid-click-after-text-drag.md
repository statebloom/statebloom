---
'@statebloom/view': patch
---

`createVirtualList` and `createTable` open the row of the first click after selected text was dragged
in Safari, which sends no `pointerdown` for it. That click selected and opened nothing (#965).
