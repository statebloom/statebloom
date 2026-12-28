---
'@statebloom/ui': patch
---

`sb-date-picker` works inside a shadow root. There, a mouse press on a day, month button or preset closed the
calendar before the click, Escape did nothing, and Tab always went to the first control (#727).
