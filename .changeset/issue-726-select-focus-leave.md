---
'@statebloom/view': patch
---

An open `sb-select` that closes because focus moved elsewhere, or because of a press outside it, no
longer pulls focus back to its trigger. A script's `focus()` and the toaster's F6 now work while the
list is open. Escape, a selection and the trigger still keep focus on the trigger (#726).
