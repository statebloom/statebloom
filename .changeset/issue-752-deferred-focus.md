---
'@statebloom/view': patch
---

A view with a deferred `schedule` gives the focus back to the child that had it when the view was defined.
The focus used to stay on `body`. It is not moved when something else was focused before the first
commit (#752).
