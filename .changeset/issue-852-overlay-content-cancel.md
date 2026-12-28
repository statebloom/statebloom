---
'@statebloom/view': patch
---

`sb-overlay`, and so `dialog()` and `drawer()` of `@statebloom/ui`, stays open when the user dismisses the
file picker of an `<input type="file">` in it, or picks the same file again. The `cancel` event of the
input closed the dialog, also a `persistent` one (#852).
