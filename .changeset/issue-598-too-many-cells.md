---
'@statebloom/view': minor
---

A development build now warns once when a list or table has more than 4,000 cells rendered (SB408). Give the grid a height, so that only the rows in view render, and a width that its columns are wider than, so that only the columns in view do. Production builds contain none of the check.
