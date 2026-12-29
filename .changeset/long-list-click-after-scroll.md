---
'@statebloom/view': patch
---

In Firefox, `<sb-table>`, `<sb-virtual-list>`, `createTable` and `createVirtualList` no longer lose a click that comes a moment after a scroll. It concerned lists with rows that grow (`row-height="auto"`) and lists too high for the browser to lay out: they correct the scrollbar once a scroll is over, and a press or a release right after that reached the grid and not the row or the checkbox under the mouse (#617).
