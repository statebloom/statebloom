---
'@statebloom/view': patch
---

A draft of a `FormAssociatedElement` that the browser restores no longer holds `{}` in place of a `File`, a `Blob`
or a buffer (#973). The saved state leaves out a member that holds one, and the form keeps its own value there.
