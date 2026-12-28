---
'@statebloom/view': minor
---

A list or table scrolls any number of rows (#601). Before, the last rows could not be reached from about a
million rows on in Chromium (half as many on a high-density screen), and Firefox lost the header at 280,000
rows of 32 px and showed nothing further on. Now 5,000,000 rows are reached by the wheel, the scrollbar, the
keys and `selectIndex()`, with the header in view.

Rows that are together higher than 4,000,000 px scroll in a range of that height. The `scrollTop` of such a
grid is not the distance to its first row, so use `selectIndex()` to go to a row and `window-change` for the
rows in view. Up to that height nothing changes.

A list created with the `restore` option also takes the scroll position from the snapshot, when its first
rows are applied. Migration: code that carried `scrollTop` over to the new list itself can go.
