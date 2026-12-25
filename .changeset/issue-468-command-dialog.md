---
'@statebloom/view': patch
'@statebloom/ui': patch
---

NVDA with Chrome reads the title and role of a dialog that opens on a command palette. It said only the
first result. In `sb-overlay`, `dialog()`, `alertDialog()` and `drawer()` a field whose `aria-controls`
names a list that shows a selected row now gets the focus two frames after the dialog opened, so a test has to
wait for it before it types (#468).
