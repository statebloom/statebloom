---
'@statebloom/ui': patch
'@statebloom/view': patch
---

`tsc` now rejects `tabs()` without `value` or `defaultValue`. Such a call rendered nothing. The same applies to a factory of your own made with `elementFactory()` from a declaration that lists a value with a default property in `required`.
