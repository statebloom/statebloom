---
'@statebloom/router': patch
---

`update()` and `canonicalize()` of `bindUrlCodec` work on a path that starts with two slashes, such
as `//x`. They threw a `TypeError` there before (#894).
