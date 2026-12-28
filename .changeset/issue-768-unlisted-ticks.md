---
'@statebloom/ui': patch
---

`<sb-declarative-form>` no longer submits a ticked value of `checkboxes` that is not among its `options`
(#768), because a refresh removed the option or `initialValues` names an unlisted one. `parse`, `commit` and
the form value get only what the user sees. The draft keeps the value, so it is ticked again once its
option is back, as for a `select`.
