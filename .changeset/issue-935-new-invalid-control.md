---
'@statebloom/view': patch
'@statebloom/ui': patch
---

A control that a `FormAssociatedElement` renders for a field that already shows an error gets `aria-invalid` and the
id of the error in `aria-describedby` (#935). A checkbox that joined a `checkboxes` field of
`sb-declarative-form` after a failed submit had neither.
