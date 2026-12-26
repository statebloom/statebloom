---
'@statebloom/ui': patch
---

`form.reset()` restores the configured choices of `sb-checkbox-group` and `checkboxGroup()`. It kept
the user's edits, so a form that was reset could still submit them. The item boxes, the "select all"
summary and the next toggle all start from the `checked` values last configured. `onChange` and
`items-change` do not run on a reset (#524).
