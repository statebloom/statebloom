---
'@statebloom/view': patch
---

A `rowHeight` of zero, a negative one and one that is not finite are reported (SB410) and replaced by
`calc(1lh + 0.75rem)`, as a CSS length of zero is. Before, such a number rendered every row of the list and called
`onWindowChange` with `NaN`.
