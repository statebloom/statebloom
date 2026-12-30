---
'@statebloom/ui': patch
'@statebloom/view': patch
---

`sb-date-picker`, `sb-slider` and `sb-select` restore their value on browser form state restore
(Back/Forward, session restore) instead of reverting to the configured one (#358).
