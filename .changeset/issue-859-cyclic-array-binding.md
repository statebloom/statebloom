---
'@statebloom/view': patch
---

`render()` no longer throws a stack overflow for an array that contains itself in a property binding
or a directive argument. It passes the array on, as lit-html's `render()` does. (#859)
