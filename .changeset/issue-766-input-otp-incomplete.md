---
'@statebloom/ui': patch
---

`sb-input-otp` with fewer digits than `length` is invalid (`patternMismatch`), so a form does not submit part of a
code. An empty one is valid unless it is `required` (#766).
