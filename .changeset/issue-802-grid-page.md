---
'@statebloom/view': patch
---

Page Down and Page Up in a grid whose rows have one height skip no row (#802). They moved by the height of the
whole grid with its header, so one or more rows between two pages never came into view. A page is now the
number of rows that fit below the header.
