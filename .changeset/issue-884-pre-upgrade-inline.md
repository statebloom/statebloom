---
'@statebloom/ui': patch
---

`pre-upgrade.css` keeps `<sb-switch>`, `<sb-checkbox>` and `<sb-avatar>` in their line before they are defined.
Two of them side by side, or one in a sentence, were stacked, and the page moved by a row when the definition
arrived. A checkbox with `layout="card"` still fills its row (#884).
