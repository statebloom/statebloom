---
'@statebloom/view': patch
---

In Firefox, `<sb-table>`, `<sb-virtual-list>`, `createTable` and `createVirtualList` no longer lose a click at
the edge of a row when a long list corrects its scrollbar between the press and the release. A touch or pen
tap on a row whose data is gone by the release now does nothing, as a mouse press already did; it called
`onActivate` with `null` (#1018).
