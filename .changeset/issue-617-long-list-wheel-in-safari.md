---
'@statebloom/view': patch
---

In Safari, `<sb-table>`, `<sb-virtual-list>`, `createTable` and `createVirtualList` no longer lose turns of the wheel. It concerned lists with rows that grow (`row-height="auto"`) and lists too high for the browser to lay out: they corrected the scrollbar 120 ms after each scroll, and a turn that came at that moment moved nothing. They now wait a second, except near the first and the last row (#617).
