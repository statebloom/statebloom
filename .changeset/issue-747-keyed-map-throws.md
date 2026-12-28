---
'@statebloom/view': patch
---

`keyedMap` no longer leaks the scopes of its keys when a mapper or a cleanup throws. A mapper that throws
while the map is created releases every key made before it; on a later update it leaves the map as it was
instead of half updated. A cleanup that throws no longer keeps `dispose()` or the removal of a key from
releasing the other keys and updating `keys()`. The error still reaches the caller. (#747)
