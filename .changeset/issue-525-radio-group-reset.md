---
'@statebloom/view': patch
---

`form.reset()` clears an `sb-radio-group` that was authored with nothing selected, also after the
group was moved in the document. The move made the user's choice the new default, so the reset kept
it (#525).
