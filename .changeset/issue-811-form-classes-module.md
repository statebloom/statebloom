---
'@statebloom/view': patch
'create-statebloom': patch
---

`fieldArray()` and `formErrorSummary()` no longer load the form-associated element module to get their classes (#811), which matters where the modules are loaded unbundled. The exports of `@statebloom/view/forms` are unchanged.
