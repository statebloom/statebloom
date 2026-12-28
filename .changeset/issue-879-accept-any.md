---
'@statebloom/ui': patch
---

`<sb-file-input accept="*/*">` takes every file (#879). It called each file of a known type a wrong type and
kept the form from being submitted. An entry of `accept` that is neither an extension nor a `type/subtype`,
such as `*` or `pdf`, has no effect, as in the browser's own dialog.
