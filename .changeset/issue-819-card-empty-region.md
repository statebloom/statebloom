---
'@statebloom/ui': patch
---

`card()` draws no region for a `media`, `header` or `footer` that is `null`, `''` or a boolean, and no body when no
child shows anything. `footer: canEdit ? actions : null` left an empty footer with a line above it (#819).
