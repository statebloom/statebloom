---
'@statebloom/view': patch
---

Filling an `sb-combobox` that has a value and no focus, as Playwright's `fill()`, an extension or a
password manager does, replaces the text instead of adding to it in Chromium. A selection a script
sets while the field gets focus is kept (#655).
