---
'@statebloom/router': patch
---

`patch()` of a `urlCodec`, and `update()` of `bindUrlCodec`, keep the repeated values of a single-valued
key that the patch does not name (#895). `codec.patch({ page: 2 }, 'status=open&status=closed')` dropped the
second `status` before. A patch that names the field still replaces all of its values, and so do
`unparse()` and `href()`, which take a whole state.
