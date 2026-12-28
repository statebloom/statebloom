---
'@statebloom/view': patch
---

Removing the highlighted option of an open `sb-select` clears the highlight, so
`aria-activedescendant` no longer names an element that is gone (#870).
