---
'@statebloom/view': patch
---

A list or table whose row height changed during an edit, or while a control in a cell had focus, goes back to
rendering only the rows in view when the edit ends (#800). It kept at least as many rows as before, also in
`onWindowChange` and `window-change`, until the row height changed again.
