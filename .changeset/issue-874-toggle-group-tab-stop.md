---
'@statebloom/view': patch
'@statebloom/ui': patch
---

Tab and Shift+Tab leave `sb-toggle-group`, and the segmented control made from it, wherever the arrow
keys have moved focus. They landed on another toggle of the group when the focused one was not the
pressed one (#874).
