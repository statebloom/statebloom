---
'@statebloom/ui': patch
---

`sb-date-picker` with `mode="range"` and `text-entry` is invalid while one of its two fields is empty and
the other is not. A form submitted the dates the picker held before, or two empty entries after a first
date was typed (#853).
