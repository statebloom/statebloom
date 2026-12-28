---
'@statebloom/ui': patch
---

`sb-date-picker` reads a typed date again that it refused for `min` or `max` when one of them changes. A date
that fits now is committed, with `input` and `change`; one that still does not stays refused (#812).
