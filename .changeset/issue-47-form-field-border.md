---
'@statebloom/view': patch
'@statebloom/ui': patch
---

The border of the native text fields `view` paints (`<input>`, `<select>`, `<textarea>`) and of the combobox input now uses the `--sb-border-control` token. Its contrast against the field fill and the page is at least 3:1 in every built-in theme (SC 1.4.11). Before, it used `--sb-border`, which measured 1.3:1 to 1.8:1, so a field's edge was hard to see. The fields keep their size, fill and focus ring.
