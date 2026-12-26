---
'@statebloom/view': patch
---

`sb-select` now updates its form value before it dispatches `change`. A handler that reads
`new FormData(form)` or calls `form.requestSubmit()` gets the new selection; it used to get the
previous one, in single and multiple mode (#519).
