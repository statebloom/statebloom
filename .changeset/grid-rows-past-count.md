---
'@statebloom/view': patch
---

A list or table shows no row past the end of its result when a `count` delta, or the `count` of a patch, is lower
than the rows it has loaded. Before, the extra rows stayed on show below the last one, where the keys could not
reach them.
